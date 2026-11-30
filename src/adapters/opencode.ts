import path from 'node:path';
import { applyEdits, modify, parse as parseJsonc } from 'jsonc-parser';
import type { AccountInfo, SessionInfo } from '../shared/types.js';
import { backupFile } from '../core/backup.js';
import { run } from '../core/exec.js';
import { exe, locate } from '../core/overrides.js';
import { exists, readText, stripAnsi, writeFileAtomic } from '../core/fsutil.js';
import { HOME } from '../core/paths.js';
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
  installCommand: () => ({ command: 'npm', args: ['install', '-g', '@opencode/cli'] }),
  updateCommand: () => ({ command: EXE(), args: ['upgrade'] }),

  // 离线安装 npm 包 (.tgz，可用 `npm pack @opencode/cli` 在联网机器上生成)；
  // 免安装的 opencode.exe 请用「指定可执行文件路径」
  localInstallTypes: ['.tgz'],
  localInstall: () => null,

  async buildLaunch(ctx) {
    const args: string[] = [];
    const env: Record<string, string | null> = {};
    const notes: string[] = [];

    const model = fullModel(ctx);
    if (model && (await setGlobalModel(model))) {
      notes.push(`已将全局 opencode.jsonc 的默认模型改为 ${model}（原文件已备份）`);
    }
    if (ctx.apiKey && ctx.provider?.opencodeEnvKey) {
      env[ctx.provider.opencodeEnvKey] = ctx.apiKey;
    }
    const needEnv = Object.keys(env).length > 0 || ctx.proxyUrl !== undefined;
    const standalone = (ctx.plan?.options?.standalone as boolean | undefined) ?? needEnv;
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
