import fs from 'node:fs/promises';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';
import type { AppConfig, ConfigFileInfo, Plan, ProviderRecord, ProviderView } from '../shared/types.js';
import { getAdapter } from '../adapters/registry.js';
import type { LaunchContext, ToolAdapter, ToolCommand } from '../adapters/types.js';
import { backupFile } from './backup.js';
import { exists, readText, writeFileAtomic } from './fsutil.js';
import { HOME } from './paths.js';
import { npmRegistryEnv } from './npm-registry.js';
import { proxyEnv, proxyUrl, resolveProxy } from './proxy.js';
import { loadConfig } from './store.js';
import { unprotect } from './secrets.js';
import { openTerminal, spawnDetached } from './terminal.js';

export function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

export function providerView(p: ProviderRecord): ProviderView {
  const { apiKeyEnc, ...rest } = p;
  return { ...rest, apiKeySet: !!apiKeyEnc };
}

export async function decryptKey(p?: ProviderRecord): Promise<string | undefined> {
  if (!p?.apiKeyEnc) return undefined;
  return unprotect(p.apiKeyEnc);
}

// ---------------- 方案启动 ----------------

export interface LaunchRequest {
  plan?: Plan;
  toolId: string;
  cwd?: string;
  resumeId?: string;
  continueLast?: boolean;
}

async function buildContext(cfg: AppConfig, req: LaunchRequest) {
  const adapter = getAdapter(req.plan?.toolId ?? req.toolId);
  const provider = req.plan?.providerId ? cfg.providers.find((p) => p.id === req.plan!.providerId) : undefined;
  if (req.plan?.providerId && !provider) throw httpError(400, '方案引用的模型服务已被删除');
  if (provider && !adapter.protocols.length) {
    throw httpError(400, `「${adapter.name}」在自身内部管理模型与账号，不支持外部模型服务，请在方案中选择「官方账号」`);
  }
  if (provider && !adapter.protocols.some((pr) => provider.endpoints[pr])) {
    throw httpError(400, `「${adapter.name}」需要 ${adapter.protocols.join('/')} 协议端点，模型服务「${provider.name}」不提供`);
  }
  const proxy = resolveProxy(cfg, req.plan?.proxy ?? 'auto', provider, adapter.defaultUseProxy ?? true);
  const cwd = req.cwd || req.plan?.workspace || cfg.lastWorkspace || HOME;
  if (!(await exists(cwd))) throw httpError(400, `工作目录不存在: ${cwd}`);
  const ctx: LaunchContext = {
    plan: req.plan,
    provider,
    apiKey: await decryptKey(provider),
    cwd,
    resumeId: req.resumeId,
    continueLast: req.continueLast,
    proxyUrl: proxy ? proxyUrl(proxy) : undefined,
  };
  return { adapter, ctx, proxy };
}

export async function checkLaunch(req: LaunchRequest): Promise<string[]> {
  const cfg = await loadConfig();
  const { adapter, ctx } = await buildContext(cfg, req);
  return adapter.checkPlan ? adapter.checkPlan(ctx) : [];
}

export async function launch(req: LaunchRequest): Promise<{ notes: string[]; cwd: string }> {
  const cfg = await loadConfig();
  const { adapter, ctx, proxy } = await buildContext(cfg, req);
  const det = await adapter.detect();
  if (!det.installed) throw httpError(400, `${adapter.name} 未安装`);
  const spec = await adapter.buildLaunch(ctx);
  const notes = [...(spec.notes ?? [])];
  notes.push(proxy ? `代理: ${proxy.name} (${proxyUrl(proxy)})` : '代理: 直连');
  const env = { ...proxyEnv(proxy), ...(spec.env ?? {}) };
  if (spec.gui || adapter.kind === 'desktop') {
    await spawnDetached({ command: spec.command, args: spec.args, cwd: ctx.cwd, env });
  } else {
    await openTerminal({ title: `${req.plan?.name ?? adapter.name} - ${ctx.cwd}`, cwd: ctx.cwd, command: spec.command, args: spec.args, env });
  }
  return { notes, cwd: ctx.cwd };
}

/** 安装 / 更新 / 登录等一次性命令：新窗口执行，走默认代理 */
export async function runToolCommand(adapter: ToolAdapter, cmd: ToolCommand, title: string): Promise<void> {
  const cfg = await loadConfig();
  const proxy = resolveProxy(cfg, 'auto', undefined, adapter.defaultUseProxy ?? true);
  const npmEnv = cmd.npm ? npmRegistryEnv(cfg) : {};
  await openTerminal({ title, cwd: cfg.lastWorkspace || HOME, command: cmd.command, args: cmd.args, env: { ...proxyEnv(proxy), ...npmEnv, ...(cmd.env ?? {}) } });
}

/** 本地安装包 → 安装命令：先问适配器，适配器不处理时按通用规则 */
export async function localInstallCommand(adapter: ToolAdapter, file: string): Promise<ToolCommand> {
  const st = await statSafe(file);
  if (!st?.isFile()) throw httpError(400, `文件不存在: ${file}`);
  const lower = file.toLowerCase();
  const types = adapter.localInstallTypes ?? [];
  if (!types.some((t) => lower.endsWith(t.toLowerCase()))) {
    throw httpError(400, `${adapter.name} 的本地安装仅支持 ${types.join(' / ') || '（无）'} 文件`);
  }
  const custom = adapter.localInstall?.(file);
  if (custom) return custom;
  // 安装 .tgz 时 npm 仍会联网下载依赖，同样使用所选镜像
  if (lower.endsWith('.tgz') || lower.endsWith('.tar.gz')) return { command: 'npm', args: ['install', '-g', file], npm: true };
  if (lower.endsWith('.msi')) return { command: 'msiexec.exe', args: ['/i', file] };
  if (lower.endsWith('.exe')) return { command: file, args: [] };
  throw httpError(400, '无法识别的安装包类型');
}

// ---------------- 原生配置文件 ----------------

export function findConfigFile(adapter: ToolAdapter, fileId: string): ConfigFileInfo {
  const f = adapter.configFiles?.().find((x) => x.id === fileId);
  if (!f) throw httpError(404, '配置文件不存在');
  return f;
}

export function validateContent(format: ConfigFileInfo['format'], content: string): string | null {
  if (format === 'json') {
    try {
      JSON.parse(content);
      return null;
    } catch (e) {
      return `JSON 格式错误: ${(e as Error).message}`;
    }
  }
  if (format === 'jsonc') {
    const errors: ParseError[] = [];
    parseJsonc(content, errors, { allowTrailingComma: true });
    if (errors.length) {
      const e = errors[0];
      const line = content.slice(0, e.offset).split('\n').length;
      return `JSONC 格式错误（第 ${line} 行）: ${printParseErrorCode(e.error)}`;
    }
  }
  return null;
}

export async function readConfigFile(f: ConfigFileInfo): Promise<{ content: string; exists: boolean }> {
  if (!(await exists(f.path))) return { content: '', exists: false };
  return { content: await readText(f.path), exists: true };
}

export async function writeConfigFile(toolId: string, f: ConfigFileInfo, content: string): Promise<string | null> {
  const err = validateContent(f.format, content);
  if (err) throw httpError(400, err);
  const backup = await backupFile(toolId, f.id, f.path, 'edit');
  await writeFileAtomic(f.path, content);
  return backup;
}

export async function statSafe(p: string) {
  try {
    return await fs.stat(p);
  } catch {
    return null;
  }
}
