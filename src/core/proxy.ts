import net from 'node:net';
import { ProxyAgent, fetch as ufetch } from 'undici';
import type { AppConfig, ProviderRecord, ProxyEntry, ProxyMode } from '../shared/types.js';

export function proxyUrl(p: ProxyEntry): string {
  return `http://${p.host}:${p.port}`;
}

/**
 * 解析方案最终使用的代理。
 * 返回 null 表示直连。
 */
export function resolveProxy(cfg: AppConfig, mode: ProxyMode, provider?: ProviderRecord, defaultUseProxy = true): ProxyEntry | null {
  const byId = (id?: string) => cfg.proxies.find((p) => p.id === id) ?? null;
  if (mode === 'none') return null;
  if (mode === 'auto') {
    if (provider ? !provider.useProxy : !defaultUseProxy) return null;
    return byId(cfg.defaultProxyId);
  }
  return byId(mode);
}

/** 生成注入给子进程的代理环境变量；直连时显式清除继承来的代理变量 */
export function proxyEnv(p: ProxyEntry | null): Record<string, string | null> {
  if (!p) {
    return { HTTPS_PROXY: null, HTTP_PROXY: null, ALL_PROXY: null, https_proxy: null, http_proxy: null };
  }
  const url = proxyUrl(p);
  return { HTTPS_PROXY: url, HTTP_PROXY: url, NO_PROXY: 'localhost,127.0.0.1,::1' };
}

export function tcpProbe(host: string, port: number, timeoutMs = 1500): Promise<number | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = net.connect({ host, port });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok ? Date.now() - start : null);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

export interface ProxyTestResult {
  tcpMs: number | null;
  httpMs?: number;
  status?: number;
  ip?: string;
  location?: string;
  error?: string;
}

/** 测试代理：TCP 连通 + 经代理请求 ipinfo 拿出口 IP 与归属地 */
export async function testProxy(p: ProxyEntry): Promise<ProxyTestResult> {
  const tcpMs = await tcpProbe(p.host, p.port);
  if (tcpMs === null) return { tcpMs, error: `无法连接 ${p.host}:${p.port}` };
  const agent = new ProxyAgent(proxyUrl(p));
  const start = Date.now();
  try {
    const res = await ufetch('https://ipinfo.io/json', {
      dispatcher: agent,
      signal: AbortSignal.timeout(8000),
    });
    const httpMs = Date.now() - start;
    const body = (await res.json().catch(() => ({}))) as Record<string, string>;
    return {
      tcpMs,
      httpMs,
      status: res.status,
      ip: body.ip,
      location: [body.country, body.region, body.city].filter(Boolean).join(' / '),
    };
  } catch (e) {
    return { tcpMs, error: `经代理请求失败: ${(e as Error).message}` };
  } finally {
    agent.close().catch(() => {});
  }
}

/** 测试某个 URL 的可达性（任意 HTTP 响应都算可达） */
export async function testUrl(url: string, proxy: ProxyEntry | null): Promise<{ ms?: number; status?: number; error?: string }> {
  const agent = proxy ? new ProxyAgent(proxyUrl(proxy)) : undefined;
  const start = Date.now();
  try {
    const res = await ufetch(url, { method: 'GET', dispatcher: agent, signal: AbortSignal.timeout(8000) });
    await res.body?.cancel().catch(() => {});
    return { ms: Date.now() - start, status: res.status };
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return { error: err.cause?.message ?? err.message };
  } finally {
    agent?.close().catch(() => {});
  }
}
