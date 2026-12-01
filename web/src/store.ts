import { reactive } from 'vue';
import type { Plan, ProviderView, ProxyEntry, ToolView, Workspace } from '../../src/shared/types';
import { get } from './api';

// 各页面共享的数据缓存，页面内修改后调用对应 refresh

export const store = reactive({
  tools: [] as ToolView[],
  toolsDetected: false,
  providers: [] as ProviderView[],
  plans: [] as Plan[],
  proxies: [] as ProxyEntry[],
  defaultProxyId: undefined as string | undefined,
  workspaces: [] as (Workspace & { exists: boolean })[],
  lastWorkspace: undefined as string | undefined,
  version: '',
  pluginDir: '',
  pluginErrors: [] as string[],
  /** 工具最新版本（只有支持检查的工具才有） */
  latest: {} as Record<string, LatestView>,
});

export interface LatestView {
  latest?: string;
  error?: string;
  current?: string;
  updateAvailable: boolean;
}

/** 查询最新版本（后端缓存 30 分钟；force 跳过缓存）。失败不打扰用户 */
export async function refreshLatest(force = false) {
  try {
    store.latest = await get<Record<string, LatestView>>(`/tools/latest${force ? '?force=1' : ''}`);
  } catch {
    /* 忽略 */
  }
}

/** 'newer' 有新版本；'latest' 已是最新；'unknown' 不支持检查或检查失败 */
export function updateState(id: string): 'newer' | 'latest' | 'unknown' {
  const l = store.latest[id];
  if (!l?.latest || l.error) return 'unknown';
  return l.updateAvailable ? 'newer' : 'latest';
}

export async function refreshTools(detect = true) {
  store.tools = await get<ToolView[]>(`/tools${detect ? '?detect=1' : ''}`);
  if (detect) store.toolsDetected = true;
}
export async function refreshProviders() {
  store.providers = await get<ProviderView[]>('/providers');
}
export async function refreshPlans() {
  store.plans = await get<Plan[]>('/plans');
}
export async function refreshProxies() {
  const r = await get<{ list: ProxyEntry[]; defaultProxyId?: string }>('/proxies');
  store.proxies = r.list;
  store.defaultProxyId = r.defaultProxyId;
}
export async function refreshWorkspaces() {
  store.workspaces = await get<(Workspace & { exists: boolean })[]>('/workspaces');
  const s = await get<{ lastWorkspace?: string; version: string; pluginDir: string; pluginErrors: string[] }>('/state');
  store.lastWorkspace = s.lastWorkspace;
  store.version = s.version;
  store.pluginDir = s.pluginDir;
  store.pluginErrors = s.pluginErrors;
}

export async function refreshAll() {
  await Promise.all([refreshTools(false), refreshProviders(), refreshPlans(), refreshProxies(), refreshWorkspaces()]);
}

export const toolName = (id: string) => store.tools.find((t) => t.id === id)?.name ?? id;
export const providerName = (id?: string) => (id ? (store.providers.find((p) => p.id === id)?.name ?? '(已删除)') : '官方账号');
export function proxyLabel(mode: string) {
  if (mode === 'auto') return '自动';
  if (mode === 'none') return '直连';
  return store.proxies.find((p) => p.id === mode)?.name ?? '(已删除)';
}
