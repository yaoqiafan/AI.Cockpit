import { ProxyAgent, fetch as ufetch } from 'undici';
import type { AppConfig, AuthResult, ProtocolCheck, ProviderCheck, ProviderRecord, ProxyEntry } from '../shared/types.js';
import { proxyUrl, resolveProxy, testUrl } from './proxy.js';

// =========================================================
//  模型服务连通测试：不只看端点能否连上，还用真实请求验证密钥与模型。
//   - anthropic：POST {base}/v1/messages，max_tokens=1（与 Claude Code 拼接方式一致，消耗极少量 token）
//   - openai：GET {base}/models 看模型是否在列表中；不支持列表时 POST /chat/completions，max_tokens=1
//   - gemini：GET {base}/v1beta/models
//  同时分别测直连 / 经代理的可达性，判断“是否需要代理”。
// =========================================================

// 结果类型在 shared/types.ts（前端共用）

const join = (base: string, p: string) => base.replace(/\/+$/, '') + p;

function errorText(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const m = typeof j.error === 'string' ? j.error : (j.error?.message ?? j.message);
    if (m) return String(m).slice(0, 300);
  } catch {
    /* 非 JSON */
  }
  return body.replace(/\s+/g, ' ').slice(0, 300);
}

/** 把 HTTP 状态与错误信息归类成可读结论 */
function classify(status: number, detail: string, model?: string): string {
  const d = detail.toLowerCase();
  if (status === 401 || status === 403) return '密钥无效或无权限';
  if (status === 402 || /insufficient|balance|quota|余额|欠费/.test(d)) return '余额不足或额度用尽';
  if (status === 429) return '请求过于频繁 / 限流（密钥有效）';
  if (/model/.test(d) && /(not.?found|not.?exist|invalid|unknown|不存在|does not|supported .*names|you passed)/.test(d)) return `模型 ${model ?? ''} 不存在或不可用`;
  if (status === 404) return '端点路径不对（404），请检查端点地址';
  if (status >= 500) return `服务端错误（${status}）`;
  return `失败（HTTP ${status}）`;
}

async function request(url: string, init: { method: string; headers: Record<string, string>; body?: string }, proxy: ProxyEntry | null) {
  const agent = proxy ? new ProxyAgent(proxyUrl(proxy)) : undefined;
  const start = Date.now();
  try {
    const res = await ufetch(url, { ...init, dispatcher: agent, signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    return { status: res.status, ms: Date.now() - start, text };
  } finally {
    agent?.close().catch(() => {});
  }
}

async function checkAnthropic(base: string, key: string, model: string, proxy: ProxyEntry | null): Promise<AuthResult> {
  const r = await request(
    join(base, '/v1/messages'),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, authorization: `Bearer ${key}`, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }),
    },
    proxy,
  );
  if (r.status === 200) return { ok: true, status: r.status, ms: r.ms, model, verdict: `密钥与模型 ${model} 可用` };
  const detail = errorText(r.text);
  return { ok: false, status: r.status, ms: r.ms, model, verdict: classify(r.status, detail, model), detail };
}

async function checkOpenAI(base: string, key: string, model: string | undefined, proxy: ProxyEntry | null): Promise<AuthResult> {
  const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const list = await request(join(base, '/models'), { method: 'GET', headers }, proxy);
  if (list.status === 200) {
    let ids: string[] = [];
    try {
      ids = ((JSON.parse(list.text) as { data?: Array<{ id: string }> }).data ?? []).map((m) => m.id);
    } catch {
      /* 列表格式不认识，只能说明鉴权通过 */
    }
    if (!model) return { ok: true, status: 200, ms: list.ms, verdict: `密钥可用（${ids.length} 个模型）` };
    const found = ids.length ? ids.some((id) => id.toLowerCase() === model.toLowerCase()) : undefined;
    if (found !== false) return { ok: true, status: 200, ms: list.ms, model, modelFound: found, verdict: `密钥与模型 ${model} 可用` };
    // 列表里没有：有的服务（如编码套餐）列表不全，再用一次真实请求确认
  } else if (list.status === 401 || list.status === 403) {
    const detail = errorText(list.text);
    return { ok: false, status: list.status, ms: list.ms, model, verdict: classify(list.status, detail, model), detail };
  }
  if (!model) return { ok: false, status: list.status, ms: list.ms, verdict: '无法获取模型列表，请填写模型后再测', detail: errorText(list.text) };
  const r = await request(
    join(base, '/chat/completions'),
    { method: 'POST', headers, body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }) },
    proxy,
  );
  if (r.status === 200) return { ok: true, status: 200, ms: r.ms, model, modelFound: list.status === 200 ? false : undefined, verdict: `密钥与模型 ${model} 可用` };
  const detail = errorText(r.text);
  return { ok: false, status: r.status, ms: r.ms, model, verdict: classify(r.status, detail, model), detail };
}

async function checkGemini(base: string, key: string, model: string | undefined, proxy: ProxyEntry | null): Promise<AuthResult> {
  const r = await request(join(base, '/v1beta/models'), { method: 'GET', headers: { 'x-goog-api-key': key } }, proxy);
  if (r.status !== 200) {
    const detail = errorText(r.text);
    return { ok: false, status: r.status, ms: r.ms, model, verdict: classify(r.status, detail, model), detail };
  }
  let names: string[] = [];
  try {
    names = ((JSON.parse(r.text) as { models?: Array<{ name: string }> }).models ?? []).map((m) => m.name.replace(/^models\//, ''));
  } catch {
    /* 忽略 */
  }
  const found = model ? names.includes(model) : undefined;
  return {
    ok: found !== false,
    status: 200,
    ms: r.ms,
    model,
    modelFound: found,
    verdict: found === false ? `密钥可用，但没有模型 ${model}` : model ? `密钥与模型 ${model} 可用` : `密钥可用（${names.length} 个模型）`,
  };
}

/**
 * @param model 要验证的模型；省略时用模型服务的第一个模型
 */
export async function checkProvider(cfg: AppConfig, p: ProviderRecord, apiKey: string | undefined, model?: string): Promise<ProviderCheck> {
  const proxy = resolveProxy(cfg, 'auto', p);
  const defProxy = resolveProxy(cfg, 'auto', undefined, true);
  const m = model?.trim() || p.models[0];
  const results: Record<string, ProtocolCheck> = {};
  await Promise.all(
    Object.entries(p.endpoints).map(async ([proto, url]) => {
      if (!url) return;
      const [direct, viaProxy] = await Promise.all([testUrl(url, null), defProxy ? testUrl(url, defProxy) : Promise.resolve(undefined)]);
      const item: ProtocolCheck = { url, direct, viaProxy };
      if (apiKey) {
        try {
          if (proto === 'anthropic') item.auth = m ? await checkAnthropic(url, apiKey, m, proxy) : { ok: false, verdict: '未填写模型，无法验证 Anthropic 端点' };
          else if (proto === 'openai') item.auth = await checkOpenAI(url, apiKey, m, proxy);
          else if (proto === 'gemini') item.auth = await checkGemini(url, apiKey, m, proxy);
        } catch (e) {
          const err = e as Error & { cause?: Error };
          item.auth = { ok: false, model: m, verdict: '请求失败', detail: err.cause?.message ?? err.message };
        }
      }
      results[proto] = item;
    }),
  );

  // 代理建议：只看可达性
  const list = Object.values(results);
  const directOk = list.length > 0 && list.every((r) => !r.direct.error);
  const proxyOk = list.length > 0 && list.every((r) => r.viaProxy && !r.viaProxy.error);
  let proxyAdvice: string | undefined;
  if (p.useProxy && directOk) proxyAdvice = '直连即可访问，可考虑关闭「走代理」';
  else if (!p.useProxy && !directOk && proxyOk) proxyAdvice = '直连不通但代理可以，建议开启「走代理」';
  else if (!directOk && !proxyOk) proxyAdvice = '直连和代理都无法访问端点，请检查地址或网络';

  return { provider: p.name, proxy: proxy?.name ?? '直连', keySet: !!apiKey, proxyAdvice, results };
}
