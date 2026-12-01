import fs from 'node:fs/promises';
import path from 'node:path';
import { applyEdits, modify, parse as parseJsonc } from 'jsonc-parser';
import type { AccountInfo, SessionInfo } from '../shared/types.js';
import { backupFile } from '../core/backup.js';
import { run } from '../core/exec.js';
import { exe, locate } from '../core/overrides.js';
import { exists, readText, stripAnsi, writeFileAtomic } from '../core/fsutil.js';
import { HOME } from '../core/paths.js';
import { npmLatest } from '../core/versions.js';
import type { LaunchContext, ToolAdapter } from './types.js';

// 路径来自 `opencode debug paths`（opencode v2）
const CONFIG_DIR = path.join(HOME, '.config', 'opencode');
const CONFIG_FILE = path.join(CONFIG_DIR, 'opencode.jsonc');
const ID = 'opencode';
const EXE = () => exe(ID, 'opencode');

/**
 * opencode v2 注意事项：
 *  - 会话存在 opencode.db（SQLite），官方不建议直接读写，一律走 `opencode session` CLI。
 *  - 默认连接后台服务（opencode service），注入给前台进程的环境变量（代理/密钥）
 *    不会传到已运行的服务里，所以方案需要注入环境时使用 --standalone 私有服务。
 *  - 不认 OPENCODE_CONFIG 环境变量，也没有 --model 参数；方案的默认模型只能写入
 *    全局 opencode.jsonc 的 "model" 字段（写入前自动备份，保留注释）。
 *  - DeepSeek / 智谱 / Z.AI 是 opencode 内置 provider，密钥优先用 `opencode auth login` 管理。
 */

function fullModel(ctx: LaunchContext): string | undefined {
  const m = ctx.plan?.model?.trim();
  if (!m) return undefined;
  if (m.includes('/')) return m;
  const pid = ctx.provider?.opencodeProviderId;
  return pid ? `${pid}/${m}` : m;
}

async function setGlobalModel(model: string): Promise<boolean> {
  const text = (await exists(CONFIG_FILE)) ? await readText(CONFIG_FILE) : '{\n  "$schema": "https://opencode.ai/config.json"\n}\n';
  const cur = (parseJsonc(text) ?? {}) as { model?: string };
  if (cur.model === model) return false;
  await backupFile('opencode', 'config', CONFIG_FILE, 'set-model');
  const edits = modify(text, ['model'], model, { formattingOptions: { insertSpaces: true, tabSize: 2 } });
  await writeFileAtomic(CONFIG_FILE, applyEdits(text, edits));
  return true;
}

/** 启动时注入的环境变量，以及是否需要私有服务（buildLaunch 与 checkPlan 共用） */
function launchEnv(ctx: LaunchContext): { env: Record<string, string | null>; standalone: boolean } {
  const env: Record<string, string | null> = {};
  if (ctx.apiKey && ctx.provider?.opencodeEnvKey) env[ctx.provider.opencodeEnvKey] = ctx.apiKey;
  const needEnv = Object.keys(env).length > 0 || ctx.proxyUrl !== undefined;
  const standalone = (ctx.plan?.options?.standalone as boolean | undefined) ?? needEnv;
  return { env, standalone };
}

/** 部分内置 provider 读取密钥的环境变量（opencode v2.4.3 实测），用于给出具体提示 */
const KNOWN_ENV_KEYS: Record<string, string> = {
  deepseek: 'DEEPSEEK_API_KEY',
  'zhipuai-coding-plan': 'ZHIPU_API_KEY',
};

const modelsCache = new Map<string, { at: number; models: string[] }>();

/**
 * 按启动时的同样条件（环境变量 + 是否私有服务）列出 opencode 可用模型。
 * 缓存 5 分钟，opencode.jsonc 变化后失效；失败返回 null（不做判断）。
 */
async function availableModels(env: Record<string, string | null>, standalone: boolean): Promise<string[] | null> {
  const mtime = (await fs.stat(CONFIG_FILE).catch(() => null))?.mtimeMs ?? 0;
  const key = JSON.stringify([env, standalone, mtime]);
  const hit = modelsCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.models;
  const r = await run(EXE(), ['models', ...(standalone ? ['--standalone'] : [])], { timeoutMs: 30_000, env: { NO_COLOR: '1', ...env } });
  if (r.code !== 0) return null;
  const models = stripAnsi(r.stdout)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^[\w.-]+\/\S+$/.test(s));
  if (!models.length) return null;
  modelsCache.set(key, { at: Date.now(), models });
  return models;
}

async function listInDir(cwd: string): Promise<SessionInfo[]> {
  const r = await run(EXE(), ['session', 'list', '--format', 'json', '-n', '100'], { cwd, timeoutMs: 20_000 });
  if (r.code !== 0) return [];
  try {
    const arr = JSON.parse(r.stdout) as Array<{ id: string; title?: string; updated: number; created?: number; directory?: string }>;
    return arr.map((s) => ({ id: s.id, title: s.title || '(无标题)', updated: s.updated, created: s.created, cwd: s.directory }));
  } catch {
    return [];
  }
}

export const opencode: ToolAdapter = {
  id: ID,
  name: 'opencode',
  command: 'opencode',
  kind: 'cli',
  description: '开源终端编程工具，内置 DeepSeek / 智谱 / Z.AI 等多家模型服务',
  homepage: 'https://opencode.ai',
  protocols: ['openai', 'anthropic'],

  async detect() {
    // 回退到 npm 全局目录：刚用 npm 装好时，服务进程的 PATH 可能还没包含它
    const npmShim = process.env.APPDATA ? [path.join(process.env.APPDATA, 'npm', 'opencode.cmd')] : [];
    const p = await locate(ID, 'opencode', npmShim);
    if (!p) return { installed: false };
    const r = await run(EXE(), ['--version'], { timeoutMs: 15000 });
    const version = r.stdout.trim().replace(/^opencode\s+/i, '');
    return { installed: true, path: p, version: version || undefined, error: r.code ? r.stderr.trim() : undefined };
  },

  // V2 的 npm 包是 @opencode/cli（opencode-ai 是 V1 旧包，装错会降级）
  installCommand: () => ({ command: 'npm', args: ['install', '-g', '@opencode/cli'], npm: true }),
  // npm 安装的 opencode 升级时内部执行 npm install -g @opencode/cli@<版本>（见其日志）
  updateCommand: () => ({ command: EXE(), args: ['upgrade'], npm: true }),
  // opencode upgrade 本身也以 npm 上 @opencode/cli 的 latest 为准（见其日志 "update check"）
  latestVersion: () => npmLatest('@opencode/cli'),

  // 离线安装 npm 包 (.tgz，可用 `npm pack @opencode/cli` 在联网机器上生成)；
  // 免安装的 opencode.exe 请用「指定可执行文件路径」
  localInstallTypes: ['.tgz'],
  localInstall: () => null,

  async buildLaunch(ctx) {
    const args: string[] = [];
    const notes: string[] = [];

    const model = fullModel(ctx);
    if (model && (await setGlobalModel(model))) {
      notes.push(`已将全局 opencode.jsonc 的默认模型改为 ${model}（原文件已备份）`);
    }
    const { env, standalone } = launchEnv(ctx);
    if (standalone) args.push('--standalone');

    if (ctx.resumeId) args.push('--session', ctx.resumeId);
    else if (ctx.continueLast) args.push('--continue');
    if (ctx.plan?.options?.autoApprove) args.push('--auto');
    args.push(...(ctx.plan?.args ?? []));
    return { command: EXE(), args, env, notes };
  },

  async checkPlan(ctx) {
    const w: string[] = [];
    if (ctx.provider && !ctx.provider.opencodeProviderId && !ctx.plan?.model?.includes('/')) {
      w.push('模型服务未设置 opencode provider id，模型名需写成 "provider/model" 形式');
    }
    if (ctx.apiKey && ctx.provider && !ctx.provider.opencodeEnvKey) {
      w.push('该模型服务未配置 opencode 环境变量名，密钥不会注入；请在「账号」页用 opencode auth login 登录');
    }
    const { env, standalone } = launchEnv(ctx);
    if (!standalone && Object.keys(env).length) {
      w.push('方案关闭了「私有服务 (--standalone)」，密钥环境变量传不到 opencode 后台服务，不会生效');
    }

    // 模型在 opencode 里不可用时（provider 没有凭据、环境变量名不对、模型 id 写错），
    // opencode 不报错，而是沿用上次使用的模型 —— 表现为“方案切了模型却没变”
    const model = fullModel(ctx);
    if (model?.includes('/')) {
      const models = await availableModels(env, standalone);
      if (models && !models.includes(model)) {
        const pid = model.split('/')[0];
        const name = model.slice(pid.length + 1);
        let msg = `opencode 中没有可用的模型 ${model}，启动后会沿用上次使用的模型。`;
        if (!models.some((m) => m.startsWith(`${pid}/`))) {
          const envKey = ctx.provider?.opencodeEnvKey;
          const known = KNOWN_ENV_KEYS[pid];
          msg += `provider「${pid}」没有可用凭据：`;
          if (envKey && known && envKey !== known) msg += `它读取的环境变量是 ${known}，模型服务里填的是 ${envKey}，请在「模型服务」里改为 ${known}；或`;
          else if (envKey) msg += `请确认环境变量名 ${envKey} 是否正确，或`;
          msg += `在「账号」页用 opencode auth login 登录 ${pid}。`;
        }
        const similar = models.filter((m) => m.endsWith(`/${name}`));
        if (similar.length) msg += `可用的同名模型：${similar.join('、')}。`;
        w.push(msg);
      }
    }
    return w;
  },

  skillDirs: () => [
    { path: path.join(HOME, '.config', 'opencode', 'skills'), source: '官方文档' },
    { path: path.join(HOME, '.claude', 'skills'), source: '官方文档（兼容 Claude Code 目录）' },
  ],

  configFiles: () => [{ id: 'config', label: '全局配置 opencode.jsonc', path: CONFIG_FILE, format: 'jsonc' }],

  sessions: {
    // opencode session list 只列出“当前目录所属项目”的会话，需逐个工作区查询后合并
    async list({ cwd, workspaces }) {
      const dirs = cwd ? [cwd] : Array.from(new Set([HOME, ...workspaces]));
      const results = await Promise.all(dirs.map(listInDir));
      const map = new Map<string, SessionInfo>();
      for (const s of results.flat()) map.set(s.id, s);
      return [...map.values()].sort((a, b) => b.updated - a.updated);
    },
    async remove(id, session) {
      if (!/^[\w-]+$/.test(id)) throw new Error('非法会话 id');
      const r = await run(EXE(), ['session', 'delete', id], { cwd: session?.cwd || HOME, timeoutMs: 20_000 });
      if (r.code !== 0) throw new Error(stripAnsi(r.stderr || r.stdout).trim() || '删除失败');
    },
  },

  accounts: {
    async status() {
      const r = await run(EXE(), ['auth', 'list'], { timeoutMs: 20_000, env: { NO_COLOR: '1' } });
      const lines = stripAnsi(r.stdout).split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
      const out: AccountInfo[] = [];
      for (const l of lines) {
        // 形如 "DeepSeek          API key                     stored"
        const cols = l.trim().split(/\s{2,}/);
        if (cols.length >= 2) out.push({ label: cols[0], detail: cols.slice(1).join(' · '), state: 'ok' });
      }
      if (!out.length) out.push({ label: '未登录任何服务', state: 'none', detail: stripAnsi(r.stderr).trim() || undefined });
      return out;
    },
    loginCommand: () => ({ command: EXE(), args: ['auth', 'login'] }),
  },

  async usage() {
    const r = await run(EXE(), ['stats'], { timeoutMs: 60_000, env: { NO_COLOR: '1' } });
    return stripAnsi(r.stdout || r.stderr).trim() || '无输出';
  },

  async listModels() {
    const r = await run(EXE(), ['models'], { timeoutMs: 30_000, env: { NO_COLOR: '1' } });
    return stripAnsi(r.stdout)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => /^[\w.-]+\/\S+$/.test(s));
  },
};
