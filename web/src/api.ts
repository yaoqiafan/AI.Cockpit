import { reactive } from 'vue';

// 访问令牌：首次由 CLI 打开的 URL ?t=xxx 带入，存 sessionStorage 后从地址栏移除
function initToken(): string {
  const url = new URL(location.href);
  const t = url.searchParams.get('t');
  if (t) {
    try {
      sessionStorage.setItem('cockpit-token', t);
    } catch {
      /* 隐私模式 */
    }
    url.searchParams.delete('t');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    return t;
  }
  try {
    return sessionStorage.getItem('cockpit-token') ?? '';
  } catch {
    return '';
  }
}

const token = initToken();

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'x-cockpit-token': token };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch('/api' + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* 非 JSON */
  }
  if (!res.ok) {
    const msg = (data as { error?: string; message?: string })?.error ?? (data as { message?: string })?.message ?? `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const get = <T>(url: string) => api<T>('GET', url);
export const post = <T>(url: string, body?: unknown) => api<T>('POST', url, body);
export const put = <T>(url: string, body?: unknown) => api<T>('PUT', url, body);
export const del = <T>(url: string) => api<T>('DELETE', url);

// ---------------- 全局提示 ----------------

export interface Toast {
  id: number;
  kind: 'ok' | 'err' | 'info';
  text: string;
}

export const toasts = reactive<Toast[]>([]);
let seq = 0;

export function toast(text: string, kind: Toast['kind'] = 'ok', ms = 3500) {
  const id = ++seq;
  toasts.push({ id, kind, text });
  setTimeout(() => {
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }, ms);
}

/** 包装异步操作：出错时自动弹出错误提示 */
export async function attempt<T>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (okText) toast(okText);
    return r;
  } catch (e) {
    toast((e as Error).message, 'err', 6000);
    return undefined;
  }
}

/** 在线更新前二次确认：更新会在新窗口直接执行，失败时可能导致工具暂时不可用 */
export function confirmUpdate(name: string, version?: string, latest?: string): boolean {
  return confirm(
    `更新 ${name}${version ? `（当前 ${version}${latest ? ` → ${latest}` : ''}）` : ''}？\n\n` +
      `将在新窗口执行官方更新命令。请先关闭正在运行的 ${name}，否则可能因文件被占用而更新失败。`,
  );
}

export function fmtTime(ms?: number): string {
  if (!ms) return '-';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtSize(b?: number): string {
  if (!b) return '';
  if (b >= 1 << 20) return (b / (1 << 20)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(b / 1024)) + ' KB';
}
