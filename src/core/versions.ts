import type { ToolAdapter } from '../adapters/types.js';
import { run } from './exec.js';
import { npmRegistryEnv } from './npm-registry.js';
import { proxyEnv, resolveProxy } from './proxy.js';
import { loadConfig } from './store.js';

// =========================================================
//  工具最新版本检查：只有最新版本确实比已安装版本高时，界面才提示更新。
//  结果缓存 30 分钟（失败只缓存 1 分钟），避免每次打开页面都联网。
// =========================================================

/** 从版本字符串中取出 x.y.z（兼容 "v2.4.3"、"2.1.333 (Claude Code)"） */
export function parseVersion(s?: string): number[] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(s ?? '');
  return m ? m.slice(1).map(Number) : null;
}

/** latest 是否高于 current；任一无法解析时返回 false（不提示更新） */
export function isNewer(latest?: string, current?: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/**
 * npm 上某个包的最新版本（走默认代理）。
 * @param registry 指定源（如本工具自己的私服）；省略时用「工具」页选择的 npm 镜像源
 */
export async function npmLatest(pkg: string, registry?: string): Promise<string> {
  const cfg = await loadConfig();
  const proxy = resolveProxy(cfg, 'auto', undefined, true);
  const env = { ...proxyEnv(proxy), ...(registry ? { npm_config_registry: registry } : npmRegistryEnv(cfg)) };
  // 冷启动的 npm 经代理首次查询可能要几十秒；--prefer-online 避免拿到本地缓存的旧元数据
  const r = await run('npm', ['view', pkg, 'version', '--prefer-online'], { timeoutMs: 45_000, env });
  const v = r.stdout.trim().split(/\s+/).pop();
  if (r.timedOut) throw new Error(`npm view ${pkg} 超时`);
  if (r.code !== 0 || !parseVersion(v)) {
    throw new Error((r.stderr.trim().split(/\r?\n/).pop() || `npm view ${pkg} 失败（退出码 ${r.code}）`).slice(0, 200));
  }
  return v!;
}

export interface LatestInfo {
  latest?: string;
  error?: string;
  checkedAt: number;
}

const cache = new Map<string, LatestInfo>();

/** 切换 npm 源后清空，下次按新源重新查询 */
export function clearLatestCache(): void {
  cache.clear();
}
const inflight = new Map<string, Promise<LatestInfo>>();

export async function latestOf(a: ToolAdapter, force = false): Promise<LatestInfo | undefined> {
  if (!a.latestVersion) return undefined;
  const hit = cache.get(a.id);
  if (!force && hit && Date.now() - hit.checkedAt < (hit.error ? 1 : 30) * 60_000) return hit;
  let p = inflight.get(a.id);
  if (!p) {
    p = a
      .latestVersion()
      .then((latest): LatestInfo => ({ latest, checkedAt: Date.now() }))
      .catch((e): LatestInfo => ({ error: (e as Error).message, checkedAt: Date.now() }))
      .then((info) => {
        cache.set(a.id, info);
        inflight.delete(a.id);
        return info;
      });
    inflight.set(a.id, p);
  }
  return p;
}
