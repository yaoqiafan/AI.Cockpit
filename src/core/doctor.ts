import path from 'node:path';
import { fetch as ufetch } from 'undici';
import { allAdapters, getAdapter } from '../adapters/registry.js';
import type { AppConfig, DoctorItem } from '../shared/types.js';
import { clashStatus } from './clash.js';
import { run } from './exec.js';
import { readText } from './fsutil.js';
import { HOME, IS_WIN } from './paths.js';
import { testProxy } from './proxy.js';
import { isNewer, latestOf } from './versions.js';

// =========================================================
//  环境体检：把排查过的常见问题做成一键检查。
//  每项独立执行、互不影响；level: ok / info / warn / error。
//  link 指向可处理的页面，fix 是可在本服务一键执行的修复动作 id。
// =========================================================

export interface DoctorContext {
  cfg: AppConfig;
  appVersion: string;
  appRegistry: string;
  appPort: number;
  selfLatest: () => Promise<{ latest?: string; error?: string }>;
}

type Check = (ctx: DoctorContext) => Promise<DoctorItem | DoctorItem[] | null>;

/** 代理：是否至少有一个可用 */
const checkProxies: Check = async ({ cfg }) => {
  if (!cfg.proxies.length) return { id: 'proxy', level: 'warn', title: '没有配置代理', detail: '需要代理的模型服务与在线安装将无法连接', link: '/proxies' };
  const rs = await Promise.all(cfg.proxies.map(async (p) => ({ p, r: await testProxy(p) })));
  const ok = rs.filter((x) => !x.r.error);
  const def = cfg.proxies.find((p) => p.id === cfg.defaultProxyId);
  const defOk = def && ok.some((x) => x.p.id === def.id);
  if (!ok.length) return { id: 'proxy', level: 'error', title: '没有可用的代理', detail: rs.map((x) => `${x.p.name}: ${x.r.error}`).join('；'), link: '/proxies' };
  if (!defOk) {
    return { id: 'proxy', level: 'warn', title: `默认代理「${def?.name ?? '未设置'}」不可用`, detail: `可用的有：${ok.map((x) => x.p.name).join('、')}，可设为默认`, link: '/proxies' };
  }
  const d = ok.find((x) => x.p.id === def!.id)!.r;
  return { id: 'proxy', level: 'ok', title: `默认代理「${def!.name}」可用`, detail: `出口 ${d.ip ?? '?'} ${d.location ?? ''}` };
};

/** Clash Verge：外部控制与默认密钥 */
const checkClash: Check = async ({ cfg, appPort }) => {
  const st = await clashStatus(cfg, appPort);
  if (!st.installed) return { id: 'clash', level: 'info', title: '未安装 Clash Verge', detail: '如需代理，可在「代理」页一键下载安装', link: '/proxies' };
  const items: DoctorItem[] = [];
  if (!st.running) items.push({ id: 'clash-running', level: 'warn', title: 'Clash Verge 未运行', link: '/proxies' });
  if (st.controller.enabled && !st.controller.secretSafe) {
    items.push({
      id: 'clash-secret',
      level: 'warn',
      title: 'Clash 外部控制使用公开的默认密钥 set-your-secret',
      detail: '本机任何程序都能用它控制 Clash；在「代理」页点「下发配置」换成随机密钥',
      link: '/proxies',
    });
  } else if (!st.controller.enabled) {
    items.push({ id: 'clash-controller', level: 'info', title: 'Clash 外部控制未开启', detail: '开启后可在本服务切换节点、模式', link: '/proxies' });
  }
  if (st.mixedPort && !st.proxyId) {
    items.push({ id: 'clash-proxy', level: 'info', title: `Clash 混合端口 ${st.mixedPort} 不在代理列表中`, link: '/proxies' });
  }
  if (!items.length) items.push({ id: 'clash', level: 'ok', title: `Clash Verge ${st.version ?? ''} 运行正常，外部控制已连通` });
  return items;
};

/** 同一命令在 PATH 中有多份安装（如原生 claude.exe 与 npm 版并存），按目录去重 */
const checkDuplicates: Check = async () => {
  if (!IS_WIN) return null;
  const items: DoctorItem[] = [];
  for (const { adapter } of allAdapters()) {
    if (!adapter.command) continue;
    const r = await run('where', [adapter.command], { timeoutMs: 8000 });
    if (r.code !== 0) continue;
    const dirs: string[] = [];
    for (const line of r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      const d = path.dirname(line).toLowerCase();
      if (!dirs.some((x) => x.toLowerCase() === d)) dirs.push(path.dirname(line));
    }
    if (dirs.length > 1) {
      items.push({
        id: `dup-${adapter.id}`,
        level: 'warn',
        title: `${adapter.name} 安装了 ${dirs.length} 份`,
        detail: `实际运行的是 PATH 中第一个：${dirs[0]}；其余：${dirs.slice(1).join('、')}。更新可能只更新了其中一份，导致版本不一致，建议卸载多余的`,
        link: `/tools/${adapter.id}?tab=install`,
      });
    }
  }
  return items.length ? items : { id: 'dup', level: 'ok', title: '没有重复安装的工具' };
};

/** 工具可更新 */
const checkToolUpdates: Check = async () => {
  const items: DoctorItem[] = [];
  await Promise.all(
    allAdapters().map(async ({ adapter: a }) => {
      const info = await latestOf(a);
      if (!info?.latest) return;
      const det = await a.detect().catch(() => undefined);
      if (det?.installed && isNewer(info.latest, det.version)) {
        items.push({ id: `upd-${a.id}`, level: 'info', title: `${a.name} 可更新：${det.version} → ${info.latest}`, link: '/tools' });
      }
    }),
  );
  return items.length ? items : { id: 'upd', level: 'ok', title: '已检查的工具都是最新版本' };
};

/** opencode 后台服务版本与命令行版本不一致（升级后没重启服务） */
const checkOpencodeService: Check = async () => {
  let svc: { version?: string } | null = null;
  try {
    svc = JSON.parse(await readText(path.join(HOME, '.local', 'state', 'opencode', 'service.json')));
  } catch {
    return null;
  }
  const det = await getAdapter('opencode').detect().catch(() => undefined);
  if (!det?.installed || !svc?.version) return null;
  const cli = det.version?.replace(/^v/, '');
  if (cli && cli !== svc.version) {
    return {
      id: 'opencode-service',
      level: 'warn',
      title: `opencode 后台服务仍是 ${svc.version}，命令行已是 ${cli}`,
      detail: '升级后需重启后台服务，否则连接后台服务的会话仍用旧版本',
      fix: 'opencode-service-restart',
      fixLabel: '重启 opencode 后台服务',
    };
  }
  return { id: 'opencode-service', level: 'ok', title: `opencode 后台服务版本一致（${svc.version}）` };
};

/** npm：.npmrc 写死的代理、默认源 */
const checkNpm: Check = async ({ cfg }) => {
  const r = await run('npm', ['config', 'get', 'proxy', 'https-proxy', 'registry'], { timeoutMs: 15_000 });
  if (r.code !== 0) return { id: 'npm', level: 'error', title: '无法运行 npm', detail: r.stderr.trim().slice(0, 200) };
  const kv = Object.fromEntries(
    r.stdout
      .split(/\r?\n/)
      .map((l) => /^([\w-]+)=(.*)$/.exec(l.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => [m[1], m[2]]),
  );
  const items: DoctorItem[] = [];
  const px = kv['https-proxy'] && kv['https-proxy'] !== 'null' ? kv['https-proxy'] : kv.proxy && kv.proxy !== 'null' ? kv.proxy : '';
  if (px) {
    items.push({
      id: 'npm-proxy',
      level: 'info',
      title: `npm 配置里写死了代理 ${px}`,
      detail: '它优先于系统代理环境变量；该代理不可用时 npm 安装/更新会失败（可用 npm config delete proxy / https-proxy 移除）',
    });
  }
  const reg = cfg.npmRegistry || kv.registry;
  if (reg) items.push({ id: 'npm-registry', level: 'ok', title: `npm 源：${reg}${cfg.npmRegistry ? '（本服务指定）' : '（npm 配置）'}`, link: '/tools' });
  return items;
};

/** 私服可达（自更新、发布用） */
const checkRegistry: Check = async ({ appRegistry, appVersion, selfLatest }) => {
  const start = Date.now();
  try {
    const res = await ufetch(appRegistry.replace(/\/*$/, '/') + '-/ping', { signal: AbortSignal.timeout(8000) });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) return { id: 'registry', level: 'error', title: `私服 ${appRegistry} 异常（HTTP ${res.status}）`, detail: '自更新与发布会失败' };
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return { id: 'registry', level: 'error', title: `私服 ${appRegistry} 无法访问`, detail: err.cause?.message ?? err.message };
  }
  const ms = Date.now() - start;
  const s = await selfLatest();
  if (s.latest && isNewer(s.latest, appVersion)) {
    return { id: 'registry', level: 'info', title: `aicockpit-go 可升级：${appVersion} → ${s.latest}`, link: '/service' };
  }
  return { id: 'registry', level: 'ok', title: `私服可访问（${ms} ms），aicockpit-go 已是最新` };
};

/** 方案引用已删除的模型服务 / 工具 */
const checkPlans: Check = async ({ cfg }) => {
  const items: DoctorItem[] = [];
  for (const p of cfg.plans) {
    if (p.providerId && !cfg.providers.some((x) => x.id === p.providerId)) {
      items.push({ id: `plan-${p.id}`, level: 'error', title: `方案「${p.name}」引用的模型服务已被删除`, link: '/plans' });
    } else if (p.providerId && !cfg.providers.find((x) => x.id === p.providerId)?.apiKeyEnc) {
      items.push({ id: `plan-key-${p.id}`, level: 'warn', title: `方案「${p.name}」的模型服务未设置密钥`, link: '/providers' });
    }
  }
  return items.length ? items : { id: 'plans', level: 'ok', title: `${cfg.plans.length} 个方案配置完整` };
};

/** Node 版本 */
const checkNode: Check = async () => {
  const major = Number(process.versions.node.split('.')[0]);
  return major >= 20
    ? { id: 'node', level: 'ok', title: `Node.js ${process.version}` }
    : { id: 'node', level: 'error', title: `Node.js ${process.version} 过旧，需要 20 以上` };
};

const CHECKS: Array<[string, Check]> = [
  ['代理', checkProxies],
  ['Clash Verge', checkClash],
  ['重复安装', checkDuplicates],
  ['工具更新', checkToolUpdates],
  ['opencode 服务', checkOpencodeService],
  ['npm', checkNpm],
  ['私服', checkRegistry],
  ['方案', checkPlans],
  ['Node.js', checkNode],
];

export async function runDoctor(ctx: DoctorContext): Promise<DoctorItem[]> {
  const groups = await Promise.all(
    CHECKS.map(async ([name, fn]) => {
      try {
        const r = await fn(ctx);
        return (r ? (Array.isArray(r) ? r : [r]) : []).map((x) => ({ ...x, group: name }));
      } catch (e) {
        return [{ id: `err-${name}`, group: name, level: 'error' as const, title: `${name} 检查出错`, detail: (e as Error).message }];
      }
    }),
  );
  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  return groups.flat().sort((a, b) => order[a.level] - order[b.level]);
}

/** 可一键执行的修复 */
export async function runDoctorFix(id: string): Promise<string> {
  if (id === 'opencode-service-restart') {
    const r = await run('opencode', ['service', 'restart'], { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().slice(0, 300) || 'opencode service restart 失败');
    return 'opencode 后台服务已重启';
  }
  throw new Error(`未知的修复项: ${id}`);
}
