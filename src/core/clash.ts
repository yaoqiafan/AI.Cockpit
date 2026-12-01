import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { unzipSync, zipSync, type Zippable } from 'fflate';
import { fetch as ufetch } from 'undici';
import { parseDocument, type Document } from 'yaml';
import type { AppConfig, ClashBackup, ClashGroup, ClashInstallJob, ClashSettings, ClashStatus } from '../shared/types.js';
import { findAppExe, fileVersion } from './apps.js';
import { run } from './exec.js';
import { ensureDir, exists, readText, writeFileAtomic } from './fsutil.js';
import { APP_DIR, BACKUP_DIR, IS_WIN } from './paths.js';
import { httpError } from './services.js';
import { spawnDetached } from './terminal.js';

// =========================================================
//  Clash Verge Rev 集成（依据 v2.5.10 源码）
//
//  - 配置目录 %APPDATA%\io.github.clash-verge-rev.clash-verge-rev
//      verge.yaml   Verge 自身设置；enable_external_controller 是外部控制总开关（新装默认 false，
//                   关闭时生成运行配置会把 external-controller 置空）
//      config.yaml  内核基础配置；external-controller / secret / external-controller-cors 在这里，
//                   Verge 启动时读取并只补缺失字段，外部写入的值会保留
//  - Verge 运行中会用内存里的配置覆盖这两个文件，所以下发配置必须先关闭 Verge 再写入。
//  - 备份 zip 与 Verge「本地备份」格式一致（profiles/ + config.yaml + verge.yaml +
//    dns_config.yaml + profiles.yaml），也可以在 Verge 里直接恢复。
// =========================================================

export const BUNDLED_VERSION = '2.5.10';
const INSTALLER = `Clash.Verge_${BUNDLED_VERSION}_x64-setup.exe`;
/** GitHub Release 公布的 SHA-256；任何来源下载后都必须匹配 */
const INSTALLER_SHA256 = '929da9303b643b80ce309ab29f618e37a5562f515d1fa55ebf5b86c822504450';
const GITHUB_URL = `https://github.com/clash-verge-rev/clash-verge-rev/releases/download/v${BUNDLED_VERSION}/${INSTALLER}`;

export const DEFAULT_CLASH_SETTINGS: ClashSettings = {
  source: 'cos',
  mirrorPrefix: 'https://gh-proxy.com/',
  cosUrl: `https://powerfocus-1253796246.cos.ap-shanghai.myqcloud.com/AICockpit/${INSTALLER}`,
};

const DATA_DIR = path.join(process.env.APPDATA ?? '', 'io.github.clash-verge-rev.clash-verge-rev');
const VERGE_YAML = path.join(DATA_DIR, 'verge.yaml');
const CONFIG_YAML = path.join(DATA_DIR, 'config.yaml');
const PROFILES_DIR = path.join(DATA_DIR, 'profiles');
/** Verge 本地备份包含的根目录文件 */
const ROOT_FILES = ['config.yaml', 'verge.yaml', 'dns_config.yaml', 'profiles.yaml'];
const DEFAULT_SECRET = 'set-your-secret';
const DEFAULT_CONTROLLER = '127.0.0.1:9097';
const EXE_NAME = 'clash-verge.exe';
const CLASH_BACKUP_DIR = path.join(BACKUP_DIR, 'clash-verge');
const DOWNLOAD_DIR = path.join(APP_DIR, 'downloads');

export function clashSettings(cfg: AppConfig): ClashSettings {
  return { ...DEFAULT_CLASH_SETTINGS, ...(cfg.clash ?? {}) };
}

// ---------------- 进程与安装位置 ----------------

async function isRunning(): Promise<boolean> {
  const r = await run('tasklist', ['/FI', `IMAGENAME eq ${EXE_NAME}`, '/FO', 'CSV', '/NH'], { timeoutMs: 8000 });
  return r.stdout.toLowerCase().includes(`"${EXE_NAME}"`);
}

async function runningExePath(): Promise<string | null> {
  const r = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', "(Get-Process -Name 'clash-verge' -ErrorAction SilentlyContinue | Select-Object -First 1).Path"],
    { timeoutMs: 10_000 },
  );
  const p = r.stdout.trim();
  return p && (await exists(p)) ? p : null;
}

let exeCache: string | null = null;

export async function findVergeExe(): Promise<string | null> {
  if (exeCache && (await exists(exeCache))) return exeCache;
  const pf = [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean) as string[];
  const found = (await runningExePath()) ?? (await findAppExe(EXE_NAME, pf.map((d) => path.join(d, 'Clash Verge', EXE_NAME))));
  exeCache = found;
  return found;
}

async function startVerge(exe: string): Promise<void> {
  await spawnDetached({ command: exe, args: [], cwd: path.dirname(exe) });
}

/** 强制结束 Verge 界面进程（服务模式下内核继续运行），等待退出 */
async function stopVerge(): Promise<void> {
  if (!(await isRunning())) return;
  await run('taskkill', ['/IM', EXE_NAME, '/F'], { timeoutMs: 10_000 });
  for (let i = 0; i < 20; i++) {
    if (!(await isRunning())) return;
    await sleep(500);
  }
  throw httpError(500, '无法关闭 Clash Verge，请手动退出后重试');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------- 配置读取 ----------------

async function readYaml(file: string): Promise<Document | null> {
  if (!(await exists(file))) return null;
  return parseDocument(await readText(file));
}

interface ControllerInfo {
  enabled: boolean;
  address?: string;
  secret?: string;
  mixedPort?: number;
  origins: string[];
}

async function controllerInfo(): Promise<ControllerInfo> {
  const [verge, conf] = await Promise.all([readYaml(VERGE_YAML), readYaml(CONFIG_YAML)]);
  const origins = conf?.getIn(['external-controller-cors', 'allow-origins']);
  const port = Number(conf?.get('mixed-port'));
  return {
    enabled: verge?.get('enable_external_controller') === true,
    address: (conf?.get('external-controller') as string | undefined) || undefined,
    secret: (conf?.get('secret') as string | undefined) ?? undefined,
    mixedPort: Number.isInteger(port) && port > 0 ? port : undefined,
    origins: Array.isArray((origins as { toJSON?: () => unknown })?.toJSON?.()) ? ((origins as { toJSON: () => string[] }).toJSON() as string[]) : [],
  };
}

function apiBase(address: string): string {
  // ":9097" / "0.0.0.0:9097" 都从本机访问
  const m = /^(.*):(\d+)$/.exec(address.trim());
  if (!m) throw httpError(400, `无法识别外部控制地址: ${address}`);
  const host = !m[1] || m[1] === '0.0.0.0' || m[1] === '[::]' ? '127.0.0.1' : m[1];
  return `http://${host}:${m[2]}`;
}

async function clashApi<T>(method: string, p: string, body?: unknown, timeoutMs = 8000): Promise<T> {
  const c = await controllerInfo();
  if (!c.enabled || !c.address) throw httpError(409, 'Clash Verge 未开启外部控制');
  const headers: Record<string, string> = {};
  if (c.secret) headers.authorization = `Bearer ${c.secret}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    res = await ufetch(apiBase(c.address) + p, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const err = e as Error & { cause?: Error };
    throw httpError(502, `连接 Clash 外部控制失败: ${err.cause?.message ?? err.message}`);
  }
  const text = await res.text();
  if (!res.ok) throw httpError(res.status === 401 ? 401 : 502, `Clash API ${res.status}: ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : null) as T;
}

// ---------------- 状态 ----------------

export async function clashStatus(cfg: AppConfig, appPort: number): Promise<ClashStatus> {
  const [exe, running, initialized] = await Promise.all([findVergeExe(), isRunning(), exists(VERGE_YAML)]);
  const c = await controllerInfo();
  const st: ClashStatus = {
    installed: !!exe,
    exePath: exe ?? undefined,
    version: exe ? await fileVersion(exe) : undefined,
    running,
    initialized,
    dataDir: DATA_DIR,
    controller: {
      enabled: c.enabled,
      address: c.address,
      secretSafe: !!c.secret && c.secret !== DEFAULT_SECRET,
      originAllowed: c.origins.includes(`http://127.0.0.1:${appPort}`),
    },
    mixedPort: c.mixedPort,
    bundledVersion: BUNDLED_VERSION,
    proxyId: c.mixedPort ? cfg.proxies.find((p) => isLocalHost(p.host) && p.port === c.mixedPort)?.id : undefined,
  };
  if (running && c.enabled && c.address) {
    try {
      const [v, conf] = await Promise.all([
        clashApi<{ version: string }>('GET', '/version', undefined, 4000),
        clashApi<{ mode: string }>('GET', '/configs', undefined, 4000),
      ]);
      st.api = { ok: true, version: v.version, mode: conf.mode };
    } catch (e) {
      st.api = { ok: false, error: (e as Error).message };
    }
  }
  return st;
}

function isLocalHost(h: string): boolean {
  return h === '127.0.0.1' || h === 'localhost';
}

// ---------------- 策略组 / 模式 ----------------

interface RawProxy {
  name: string;
  type: string;
  now?: string;
  all?: string[];
  history?: Array<{ delay: number }>;
}

export async function clashGroups(): Promise<ClashGroup[]> {
  const { proxies } = await clashApi<{ proxies: Record<string, RawProxy> }>('GET', '/proxies');
  const lastDelay = (n: string) => proxies[n]?.history?.at(-1)?.delay ?? 0;
  const groups = Object.values(proxies).filter((p) => Array.isArray(p.all));
  // 按 GLOBAL 中的顺序排列（与 Verge 界面一致），GLOBAL 放最后
  const order = proxies.GLOBAL?.all ?? [];
  const rank = (n: string) => (n === 'GLOBAL' ? Number.MAX_SAFE_INTEGER : order.indexOf(n) < 0 ? order.length : order.indexOf(n));
  return groups
    .sort((a, b) => rank(a.name) - rank(b.name))
    .map((g) => ({
      name: g.name,
      type: g.type,
      now: g.now,
      all: g.all!,
      delays: Object.fromEntries(g.all!.map((n) => [n, lastDelay(n)])),
    }));
}

export async function selectProxy(group: string, name: string): Promise<void> {
  await clashApi('PUT', `/proxies/${encodeURIComponent(group)}`, { name });
}

/**
 * 切换代理模式，与 Verge 自己的 change_clash_mode 对齐：
 *  1. PATCH 内核 —— 立即生效；
 *  2. 关闭现有连接 —— 否则已建立的连接仍按旧模式转发，看起来“没生效”；
 *  3. 写入 Verge 的 config.yaml 并重启 Verge —— Verge 界面读的是它保存的模式，
 *     且重新生成配置（如订阅自动更新）时会按保存的模式把内核改回去。
 *     Verge 没有对外的切换接口，运行中又会用内存配置覆盖文件，只能“关闭 → 写入 → 启动”。
 */
export async function setMode(mode: string): Promise<{ restarted: boolean }> {
  if (!['rule', 'global', 'direct'].includes(mode)) throw httpError(400, '模式只能是 rule / global / direct');
  await clashApi('PATCH', '/configs', { mode });
  await clashApi('DELETE', '/connections').catch(() => {});

  const conf = await readYaml(CONFIG_YAML);
  if (!conf || conf.get('mode') === mode) return { restarted: false };
  const exe = await findVergeExe();
  const wasRunning = await isRunning();
  await stopVerge();
  const fresh = (await readYaml(CONFIG_YAML))!; // 关闭后重读，避免覆盖 Verge 退出前写入的内容
  fresh.set('mode', mode);
  await writeFileAtomic(CONFIG_YAML, fresh.toString());
  if (exe && wasRunning) await startVerge(exe);
  return { restarted: wasRunning };
}

/**
 * 导入订阅：调用 Verge 的 clash://install-config 深链接，由 Verge 自己下载并保存订阅。
 * Verge 会把 "url=" 之后的全部内容当作订阅地址，因此 url 必须放在最后。
 */
export async function importSubscription(url: string, name?: string): Promise<void> {
  if (!/^https?:\/\/\S+$/.test(url)) throw httpError(400, '订阅地址必须是 http(s) 链接');
  if (!(await findVergeExe())) throw httpError(400, '未安装 Clash Verge');
  const q = name?.trim() ? `name=${encodeURIComponent(name.trim())}&` : '';
  const link = `clash://install-config?${q}url=${encodeURIComponent(url)}`;
  // 经 ShellExecute 打开深链接（Verge 未运行时会被拉起）
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${link.replace(/'/g, "''")}'`], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

export async function groupDelay(group: string): Promise<Record<string, number>> {
  const url = encodeURIComponent('https://www.gstatic.com/generate_204');
  return clashApi<Record<string, number>>('GET', `/group/${encodeURIComponent(group)}/delay?url=${url}&timeout=5000`, undefined, 20_000);
}

// ---------------- 备份 / 恢复（Verge 本地备份格式） ----------------

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function safeBackupName(name: string): string {
  if (!/^[\w.-]+\.zip$/.test(name)) throw httpError(400, '非法的备份名');
  return name;
}

export function backupPath(name: string): string {
  return path.join(CLASH_BACKUP_DIR, safeBackupName(name));
}

/** 打包当前配置，返回备份名；配置目录不存在时返回 null */
export async function createBackup(reason = 'manual'): Promise<string | null> {
  if (!(await exists(DATA_DIR))) return null;
  const profiles: Zippable = {};
  if (await exists(PROFILES_DIR)) {
    for (const f of await fs.readdir(PROFILES_DIR, { withFileTypes: true })) {
      if (f.isFile()) profiles[f.name] = new Uint8Array(await fs.readFile(path.join(PROFILES_DIR, f.name)));
    }
  }
  const files: Zippable = { profiles };
  for (const f of ROOT_FILES) {
    const p = path.join(DATA_DIR, f);
    if (await exists(p)) files[f] = new Uint8Array(await fs.readFile(p));
  }
  await ensureDir(CLASH_BACKUP_DIR);
  const name = `${stamp()}_${reason.replace(/[^\w-]/g, '')}.zip`;
  await fs.writeFile(path.join(CLASH_BACKUP_DIR, name), zipSync(files, { level: 0 }));
  await pruneBackups();
  return name;
}

async function pruneBackups(keep = 20): Promise<void> {
  const list = (await fs.readdir(CLASH_BACKUP_DIR)).filter((f) => f.endsWith('.zip')).sort();
  for (const f of list.slice(0, Math.max(0, list.length - keep))) await fs.unlink(path.join(CLASH_BACKUP_DIR, f)).catch(() => {});
}

export async function listClashBackups(): Promise<ClashBackup[]> {
  if (!(await exists(CLASH_BACKUP_DIR))) return [];
  const out: ClashBackup[] = [];
  for (const name of (await fs.readdir(CLASH_BACKUP_DIR)).filter((f) => f.endsWith('.zip'))) {
    const st = await fs.stat(path.join(CLASH_BACKUP_DIR, name));
    out.push({ name, time: st.mtimeMs, size: st.size });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

/** 校验并解出备份包中允许写回的文件（只认 Verge 备份里的那几类，防止路径穿越） */
function readBackupZip(data: Uint8Array): Array<{ rel: string; data: Uint8Array }> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data);
  } catch {
    throw httpError(400, '不是有效的 zip 文件');
  }
  const out: Array<{ rel: string; data: Uint8Array }> = [];
  for (const [name, buf] of Object.entries(entries)) {
    if (name.endsWith('/')) continue;
    if (ROOT_FILES.includes(name) || /^profiles\/[\w.-]+$/.test(name)) out.push({ rel: name, data: buf });
  }
  if (!out.some((e) => e.rel === 'verge.yaml' || e.rel === 'config.yaml')) {
    throw httpError(400, '备份包中没有 verge.yaml / config.yaml，不像是 Clash Verge 的备份');
  }
  return out;
}

/**
 * 恢复备份（本机备份名或外部 zip 文件路径）：先备份当前配置 → 关闭 Verge → 写回 → 启动 Verge。
 * profiles 目录只覆盖备份中有的文件，不删除其他文件。
 */
export async function restoreClash(source: { name?: string; file?: string }): Promise<{ before: string | null }> {
  const file = source.name ? backupPath(source.name) : source.file;
  if (!file || !(await exists(file))) throw httpError(404, '备份文件不存在');
  const entries = readBackupZip(new Uint8Array(await fs.readFile(file)));
  const exe = await findVergeExe();
  const before = await createBackup('before-restore');
  await stopVerge();
  for (const e of entries) {
    const dest = path.join(DATA_DIR, ...e.rel.split('/'));
    await ensureDir(path.dirname(dest));
    await fs.writeFile(dest, e.data);
  }
  if (exe) await startVerge(exe);
  return { before };
}

// ---------------- 下发外部控制配置 ----------------

async function waitFor(cond: () => Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return true;
    await sleep(800);
  }
  return cond();
}

/**
 * 开启外部控制：备份 → 关闭 Verge → 改 verge.yaml / config.yaml → 启动 Verge → 等待 API 可用。
 *  - enable_external_controller: true
 *  - external-controller 为空时设为 127.0.0.1:9097
 *  - secret 为空或默认值 set-your-secret 时换成随机密钥
 *  - allow-origins 加入本服务地址（浏览器直连 API 时需要；本服务自身从后台调用不受 CORS 限制）
 */
export async function applyController(appPort: number): Promise<{ backup: string | null; changes: string[]; apiOk: boolean }> {
  if (!IS_WIN) throw httpError(400, '当前仅支持 Windows');
  const exe = await findVergeExe();
  if (!exe) throw httpError(400, '未安装 Clash Verge');

  // 新装从未启动过：先启动一次让 Verge 生成配置目录
  if (!(await exists(VERGE_YAML)) || !(await exists(CONFIG_YAML))) {
    if (!(await isRunning())) await startVerge(exe);
    const ok = await waitFor(async () => (await exists(VERGE_YAML)) && (await exists(CONFIG_YAML)), 45_000);
    if (!ok) throw httpError(500, 'Clash Verge 首次启动后仍未生成配置文件，请手动打开一次 Clash Verge 后重试');
    await sleep(2000); // 等它把文件写完
  }

  const backup = await createBackup('before-apply');
  await stopVerge();

  const changes: string[] = [];
  const verge = (await readYaml(VERGE_YAML))!;
  if (verge.get('enable_external_controller') !== true) {
    verge.set('enable_external_controller', true);
    changes.push('开启外部控制');
  }
  const conf = (await readYaml(CONFIG_YAML))!;
  if (!String(conf.get('external-controller') ?? '').trim()) {
    conf.set('external-controller', DEFAULT_CONTROLLER);
    changes.push(`监听地址设为 ${DEFAULT_CONTROLLER}`);
  }
  const secret = String(conf.get('secret') ?? '');
  if (!secret || secret === DEFAULT_SECRET) {
    conf.set('secret', crypto.randomBytes(16).toString('hex'));
    changes.push('生成随机密钥（替换默认的 set-your-secret）');
  }
  const origin = `http://127.0.0.1:${appPort}`;
  const cur = conf.getIn(['external-controller-cors', 'allow-origins']) as { toJSON?: () => unknown } | undefined;
  const list = Array.isArray(cur?.toJSON?.()) ? (cur!.toJSON!() as string[]) : [];
  if (!list.includes(origin)) {
    conf.setIn(['external-controller-cors', 'allow-origins'], [...list, origin]);
    changes.push(`允许来源加入 ${origin}`);
  }
  if (changes.length) {
    await writeFileAtomic(VERGE_YAML, verge.toString());
    await writeFileAtomic(CONFIG_YAML, conf.toString());
  }

  await startVerge(exe);
  const apiOk = await waitFor(async () => {
    try {
      await clashApi('GET', '/version', undefined, 3000);
      return true;
    } catch {
      return false;
    }
  }, 30_000);
  return { backup, changes, apiOk };
}

// ---------------- 下载并安装 ----------------

const job: ClashInstallJob = { state: 'idle', received: 0, total: 0 };

export function installJob(): ClashInstallJob {
  return { ...job };
}

export function installerUrl(s: ClashSettings): string {
  if (s.source === 'cos') return s.cosUrl;
  if (s.source === 'mirror') return s.mirrorPrefix.replace(/\/*$/, '/') + GITHUB_URL;
  return GITHUB_URL;
}

async function sha256(file: string): Promise<string> {
  const h = crypto.createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

/** 运行安装程序：经 ShellExecute 启动，需要管理员权限时会正常弹出 UAC */
function launchInstaller(file: string): void {
  const q = file.replace(/'/g, "''");
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process -FilePath '${q}'`], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

/** 后台下载（直连，不走代理）→ 校验 SHA-256 → 打开正常的安装界面。已有校验通过的缓存则直接安装 */
export function startInstall(s: ClashSettings): ClashInstallJob {
  if (job.state === 'downloading' || job.state === 'verifying') throw httpError(409, '正在下载中');
  const url = installerUrl(s);
  if (!/^https?:\/\//.test(url)) throw httpError(400, `下载地址无效: ${url}`);
  Object.assign(job, { state: 'downloading', source: s.source, url, received: 0, total: 0, error: undefined });
  void (async () => {
    const final = path.join(DOWNLOAD_DIR, INSTALLER);
    try {
      await ensureDir(DOWNLOAD_DIR);
      if ((await exists(final)) && (await sha256(final)) === INSTALLER_SHA256) {
        job.state = 'launched';
        launchInstaller(final);
        return;
      }
      const res = await ufetch(url, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      job.total = Number(res.headers.get('content-length')) || 0;
      const part = `${final}.part`;
      const hash = crypto.createHash('sha256');
      const meter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          job.received += chunk.length;
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream), meter, createWriteStream(part));
      job.state = 'verifying';
      const digest = hash.digest('hex');
      if (digest !== INSTALLER_SHA256) {
        await fs.unlink(part).catch(() => {});
        throw new Error(`SHA-256 校验失败（${digest.slice(0, 12)}…），安装包可能被篡改或下载不完整，已删除。可换一个下载源重试`);
      }
      await fs.rename(part, final);
      job.state = 'launched';
      launchInstaller(final);
    } catch (e) {
      const err = e as Error & { cause?: Error };
      Object.assign(job, { state: 'error', error: err.cause?.message ? `${err.message}: ${err.cause.message}` : err.message });
    }
  })();
  return installJob();
}

export function invalidateExeCache(): void {
  exeCache = null;
}
