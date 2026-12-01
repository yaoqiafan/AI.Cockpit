import type { AppConfig, UsageDay, UsageGroup, UsageSummary } from '../shared/types.js';
import { run } from './exec.js';
import { proxyEnv, resolveProxy } from './proxy.js';

// =========================================================
//  用量汇总：ccusage 同时统计 Claude Code 与 opencode 的本地会话日志
//  （daily --json 的 metadata.agents 含 claude / opencode）。
//  按天、按模型、按模型服务（模型名匹配「模型服务」里登记的模型）汇总。
//  ccusage 读的是本地日志，只有首次 npx 下载包需要联网。结果缓存 5 分钟。
// =========================================================

interface CcModel {
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  cost: number;
}

interface CcDay {
  /** 新版 ccusage 用 period，旧版用 date */
  period?: string;
  date?: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  totalTokens?: number;
  totalCost: number;
  modelBreakdowns?: CcModel[];
  metadata?: { agents?: string[] };
}

const cache = new Map<number, { at: number; data: UsageSummary }>();

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/** 模型名 → 模型服务名：先匹配「模型服务」中登记的模型，再按常见前缀归类 */
function providerOf(cfg: AppConfig, model: string): string {
  const m = model.toLowerCase().replace(/\[.*\]$/, '');
  for (const p of cfg.providers) if (p.models.some((x) => x.toLowerCase() === m)) return p.name;
  if (m.startsWith('claude-')) return 'Claude 官方账号';
  if (m.startsWith('gemini')) return 'Google Gemini';
  if (m.startsWith('deepseek')) return 'DeepSeek';
  if (m.startsWith('glm')) return '智谱 / Z.AI';
  if (m.startsWith('kimi') || m.startsWith('k3')) return 'Kimi';
  return '其他';
}

function addTo(map: Map<string, UsageGroup>, key: string, m: CcModel) {
  const g = map.get(key) ?? { name: key, inputTokens: 0, outputTokens: 0, cacheTokens: 0, cost: 0 };
  g.inputTokens += m.inputTokens ?? 0;
  g.outputTokens += m.outputTokens ?? 0;
  g.cacheTokens += (m.cacheCreationTokens ?? 0) + (m.cacheReadTokens ?? 0);
  g.cost += m.cost ?? 0;
  map.set(key, g);
}

export async function getUsage(cfg: AppConfig, days: number, force = false): Promise<UsageSummary> {
  const hit = cache.get(days);
  if (!force && hit && Date.now() - hit.at < 5 * 60_000) return hit.data;

  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  const proxy = resolveProxy(cfg, 'auto', undefined, true);
  const exec = (extra: string[]) =>
    run('npx', [...extra, '-y', 'ccusage@latest', 'daily', '--json', '--since', ymd(since)], {
      timeoutMs: 240_000,
      env: { ...proxyEnv(proxy), NO_COLOR: '1', FORCE_COLOR: '0' },
    });
  // 优先用本地缓存的 ccusage（它只读本地日志，不必每次联网查新版本）；没有缓存时再联网
  let r = await exec(['--prefer-offline']);
  if (r.code !== 0 && !r.stdout.includes('{')) r = await exec([]);
  if (r.timedOut) throw new Error('ccusage 运行超时（首次需要下载，网络慢时可稍后重试）');
  const start = r.stdout.indexOf('{');
  if (r.code !== 0 || start < 0) throw new Error((r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300) || 'ccusage 运行失败');
  const json = JSON.parse(r.stdout.slice(start)) as { daily?: CcDay[]; totals?: { totalCost?: number; unpricedModels?: string[] } };

  const byModel = new Map<string, UsageGroup>();
  const byProvider = new Map<string, UsageGroup>();
  const agents = new Set<string>();
  const daysOut: UsageDay[] = (json.daily ?? []).map((d) => {
    for (const a of d.metadata?.agents ?? []) agents.add(a);
    for (const m of d.modelBreakdowns ?? []) {
      addTo(byModel, m.modelName, m);
      addTo(byProvider, providerOf(cfg, m.modelName), m);
    }
    return {
      date: d.period ?? d.date ?? '',
      inputTokens: d.inputTokens,
      outputTokens: d.outputTokens,
      cacheTokens: (d.cacheCreationTokens ?? 0) + (d.cacheReadTokens ?? 0),
      cost: d.totalCost ?? 0,
      models: (d.modelBreakdowns ?? []).map((m) => m.modelName),
    };
  });
  const sortGroups = (m: Map<string, UsageGroup>) => [...m.values()].sort((a, b) => b.cost - a.cost || b.outputTokens - a.outputTokens);

  const data: UsageSummary = {
    days,
    since: ymd(since),
    agents: [...agents],
    totalCost: json.totals?.totalCost ?? daysOut.reduce((s, d) => s + d.cost, 0),
    totalOutput: daysOut.reduce((s, d) => s + d.outputTokens, 0),
    totalInput: daysOut.reduce((s, d) => s + d.inputTokens, 0),
    totalCache: daysOut.reduce((s, d) => s + d.cacheTokens, 0),
    daily: daysOut.sort((a, b) => b.date.localeCompare(a.date)),
    byModel: sortGroups(byModel),
    byProvider: sortGroups(byProvider),
    unpricedModels: json.totals?.unpricedModels ?? [],
  };
  cache.set(days, { at: Date.now(), data });
  return data;
}
