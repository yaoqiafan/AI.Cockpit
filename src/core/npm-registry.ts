import { ProxyAgent, fetch as ufetch } from 'undici';
import type { AppConfig } from '../shared/types.js';
import { proxyUrl, resolveProxy } from './proxy.js';

// =========================================================
//  npm 镜像源：用于经 npm 安装/更新的工具（opencode）以及最新版本查询。
//  未设置时跟随用户自己的 npm 配置（.npmrc）。
//  通过 npm_config_registry 环境变量注入，优先级高于 .npmrc，不改用户文件。
//  国内镜像加入 npm_config_noproxy，直连不绕代理。
// =========================================================

export interface NpmMirror {
  id: string;
  name: string;
  url: string;
}

export const NPM_MIRRORS: NpmMirror[] = [
  { id: 'official', name: 'npm 官方', url: 'https://registry.npmjs.org/' },
  { id: 'npmmirror', name: 'npmmirror（阿里）', url: 'https://registry.npmmirror.com/' },
  { id: 'tencent', name: '腾讯云', url: 'https://mirrors.cloud.tencent.com/npm/' },
  { id: 'huawei', name: '华为云', url: 'https://repo.huaweicloud.com/repository/npm/' },
];

export function normalizeRegistry(url: string): string {
  const u = url.trim();
  if (!u) return '';
  if (!/^https?:\/\/[^\s/]+/.test(u)) throw new Error('npm 源必须是 http(s) 地址');
  return u.endsWith('/') ? u : `${u}/`;
}

const isOfficial = (url: string) => /\/\/registry\.npmjs\.org\//.test(url);

/** 注入给 npm 子进程的环境变量；未设置镜像时返回空对象（跟随 .npmrc） */
export function npmRegistryEnv(cfg: AppConfig): Record<string, string> {
  const url = cfg.npmRegistry;
  if (!url) return {};
  const env: Record<string, string> = { npm_config_registry: url };
  if (!isOfficial(url)) env.npm_config_noproxy = ['localhost', '127.0.0.1', new URL(url).hostname].join(',');
  return env;
}

/** 测速：取 npm 包自身的 latest 元数据（很小）；官方源走默认代理，镜像直连 */
export async function measureRegistry(cfg: AppConfig, url: string): Promise<{ url: string; ms?: number; error?: string }> {
  const proxy = isOfficial(url) ? resolveProxy(cfg, 'auto', undefined, true) : null;
  const agent = proxy ? new ProxyAgent(proxyUrl(proxy)) : undefined;
  const start = Date.now();
  try {
    const res = await ufetch(`${url}npm/latest`, { dispatcher: agent, signal: AbortSignal.timeout(8000) });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) return { url, error: `HTTP ${res.status}` };
    return { url, ms: Date.now() - start };
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return { url, error: err.cause?.message ?? err.message };
  } finally {
    agent?.close().catch(() => {});
  }
}
