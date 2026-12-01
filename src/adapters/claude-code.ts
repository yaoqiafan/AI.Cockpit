import fs from 'node:fs/promises';
import path from 'node:path';
import type { AccountInfo, SessionInfo } from '../shared/types.js';
import { copyExeInstall, psInstaller } from '../core/apps.js';
import { run } from '../core/exec.js';
import { exe, locate } from '../core/overrides.js';
import { exists, readText, stripAnsi, writeFileAtomic } from '../core/fsutil.js';
import { HOME, RUNTIME_DIR } from '../core/paths.js';
import { npmLatest } from '../core/versions.js';
import type { LaunchContext, ToolAdapter } from './types.js';

const CLAUDE_DIR = path.join(HOME, '.claude');
const SETTINGS = path.join(CLAUDE_DIR, 'settings.json');
const PROJECTS = path.join(CLAUDE_DIR, 'projects');
const ID = 'claude-code';
const EXE = () => exe(ID, 'claude');
/** 原生安装器的安装位置 */
const NATIVE_BIN_DIR = path.join(HOME, '.local', 'bin');
const NATIVE_EXE = path.join(NATIVE_BIN_DIR, 'claude.exe');


/**
 * 接入第三方模型服务的方式：
 *  - 非敏感项（BASE_URL、模型名）写入运行时 settings 文件，经 --settings 传入。
 *    --settings 的优先级高于 ~/.claude/settings.json，用户全局 env 不会把它覆盖。
 *  - Token 只走进程环境变量，不落盘；若全局 settings.json 的 env 里也写了
 *    token，会覆盖进程环境 —— checkPlan 会给出提示。
 *  全程不改写用户的 ~/.claude/settings.json。
 */
function providerEnv(ctx: LaunchContext): { settingsEnv: Record<string, string>; procEnv: Record<string, string | null> } {
  const settingsEnv: Record<string, string> = {};
  const procEnv: Record<string, string | null> = {};
  const p = ctx.provider;
  if (!p) return { settingsEnv, procEnv };
  const base = p.endpoints.anthropic;
  if (!base) throw new Error(`模型服务「${p.name}」没有 Anthropic 兼容端点，不能用于 Claude Code`);
  settingsEnv.ANTHROPIC_BASE_URL = base;
  const model = ctx.plan?.model;
  if (model) {
    settingsEnv.ANTHROPIC_MODEL = model;
    settingsEnv.ANTHROPIC_DEFAULT_OPUS_MODEL = model;
    settingsEnv.ANTHROPIC_DEFAULT_SONNET_MODEL = model;
    settingsEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL = ctx.plan?.smallModel || model;
  }
  // 第三方模型名 Claude Code 不认识，会按 100 万 token 估算上下文（自动压缩可能触发太晚）；
  // 方案里填了真实大小就经 CLAUDE_CODE_MAX_CONTEXT_TOKENS 告诉它。
  // 模型名带 [1m] 时 Claude Code 固定按 100 万，要设得更小还需 CLAUDE_CODE_DISABLE_1M_CONTEXT=1
  const ctxTokens = Number(ctx.plan?.options?.contextTokens);
  if (Number.isInteger(ctxTokens) && ctxTokens >= 8000) {
    settingsEnv.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(ctxTokens);
    if (ctxTokens < 1_000_000 && /\[1m\]/i.test(`${model ?? ''}${ctx.plan?.smallModel ?? ''}`)) settingsEnv.CLAUDE_CODE_DISABLE_1M_CONTEXT = '1';
  }
  if (ctx.apiKey) {
    procEnv.ANTHROPIC_AUTH_TOKEN = ctx.apiKey;
    procEnv.ANTHROPIC_API_KEY = null; // 两者同时存在时 Claude Code 会提示冲突
  }
  return { settingsEnv, procEnv };
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    for (const c of content) {
      if (c && typeof c === 'object' && (c as { type?: string }).type === 'text') {
        return String((c as { text?: string }).text ?? '');
      }
    }
  }
  return '';
}

/** 读取会话文件开头一段，提取 cwd 和第一条真正的用户消息 */
async function peekSession(file: string): Promise<{ cwd?: string; title: string }> {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(128 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const lines = buf.subarray(0, bytesRead).toString('utf8').split('\n');
    let cwd: string | undefined;
    let title = '';
    let summary = '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line);
      } catch {
        continue; // 末尾被截断的行
      }
      if (!cwd && typeof o.cwd === 'string') cwd = o.cwd;
      if (o.type === 'summary' && typeof o.summary === 'string') summary ||= o.summary;
      if (!title && o.type === 'user' && !o.isMeta) {
        const msg = o.message as { content?: unknown } | undefined;
        const t = textOf(msg?.content).trim();
        if (t && !t.startsWith('<') && !t.startsWith('Caveat:')) title = t;
      }
      if (cwd && title) break;
    }
    return { cwd, title: (summary || title || '(无标题)').replace(/\s+/g, ' ').slice(0, 120) };
  } finally {
    await fh.close();
  }
}

export const claudeCode: ToolAdapter = {
  id: ID,
  name: 'Claude Code',
  command: 'claude',
  kind: 'cli',
  description: 'Anthropic 官方终端编程工具；可通过 Anthropic 兼容端点接入 DeepSeek / GLM 等模型服务',
  homepage: 'https://code.claude.com',
  protocols: ['anthropic'],

  async detect() {
    const p = await locate(ID, 'claude', [NATIVE_EXE]);
    if (!p) return { installed: false };
    const r = await run(EXE(), ['--version'], { timeoutMs: 15000 });
    const version = r.stdout.trim().split(/\s+/)[0];
    return { installed: true, path: p, version: version || undefined, error: r.code ? r.stderr.trim() : undefined };
  },

  // 官方推荐原生安装器；已安装后用内置的 claude update 更新
  installCommand: () => psInstaller('https://claude.ai/install.ps1'),
  updateCommand: () => ({ command: EXE(), args: ['update'] }),
  // 原生版与 npm 版同步发布，用 npm 上的版本号判断
  latestVersion: () => npmLatest('@anthropic-ai/claude-code'),

  // 离线安装：原生版 claude.exe 直接复制到 ~/.local/bin（不调用 `claude install`，它可能联网下载）；
  // npm 包 (.tgz) 走通用规则
  localInstallTypes: ['.exe', '.tgz'],
  localInstall: (file) =>
    /\.exe$/i.test(file)
      ? copyExeInstall(file, NATIVE_BIN_DIR, 'claude.exe')
      : null,

  async buildLaunch(ctx) {
    const args: string[] = [];
    const notes: string[] = [];
    const { settingsEnv, procEnv } = providerEnv(ctx);
    if (Object.keys(settingsEnv).length) {
      const file = path.join(RUNTIME_DIR, `claude-settings-${ctx.plan?.id ?? 'default'}.json`);
      await writeFileAtomic(file, JSON.stringify({ env: settingsEnv }, null, 2));
      args.push('--settings', file);
      notes.push(`模型服务: ${ctx.provider!.name} (${settingsEnv.ANTHROPIC_BASE_URL})`);
    }
    if (ctx.resumeId) args.push('--resume', ctx.resumeId);
    else if (ctx.continueLast) args.push('--continue');
    if (ctx.plan?.options?.skipPermissions) args.push('--dangerously-skip-permissions');
    args.push(...(ctx.plan?.args ?? []));
    return { command: EXE(), args, env: procEnv, notes };
  },

  async checkPlan(ctx) {
    const warns: string[] = [];
    if (!ctx.provider) return warns;
    try {
      const s = JSON.parse(await readText(SETTINGS)) as { env?: Record<string, string> };
      const env = s.env ?? {};
      for (const k of ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']) {
        if (env[k]) warns.push(`~/.claude/settings.json 的 env 中设置了 ${k}，会覆盖方案注入的密钥，建议删除该字段`);
      }
      if (s && (s as Record<string, unknown>).apiKeyHelper) warns.push('~/.claude/settings.json 配置了 apiKeyHelper，可能覆盖方案注入的密钥');
    } catch {
      /* 文件不存在或非法 JSON，忽略 */
    }
    if (!ctx.apiKey) warns.push(`模型服务「${ctx.provider.name}」未设置 API Key`);
    return warns;
  },

  skillDirs: () => [{ path: path.join(CLAUDE_DIR, 'skills'), source: '官方文档' }],

  configFiles: () => [
    { id: 'settings', label: '全局设置 settings.json', path: SETTINGS, format: 'json' },
    { id: 'claude-md', label: '全局记忆 CLAUDE.md', path: path.join(CLAUDE_DIR, 'CLAUDE.md'), format: 'markdown' },
  ],

  sessions: {
    async list({ cwd }) {
      if (!(await exists(PROJECTS))) return [];
      const out: SessionInfo[] = [];
      for (const dir of await fs.readdir(PROJECTS)) {
        const full = path.join(PROJECTS, dir);
        let files: string[];
        try {
          files = (await fs.readdir(full)).filter((f) => f.endsWith('.jsonl'));
        } catch {
          continue;
        }
        for (const f of files) {
          const file = path.join(full, f);
          const st = await fs.stat(file);
          if (st.size === 0) continue;
          out.push({ id: f.slice(0, -6), title: '', updated: st.mtimeMs, created: st.birthtimeMs, size: st.size, cwd: file });
        }
      }
      out.sort((a, b) => b.updated - a.updated);
      // 只解析最近的 300 个，避免会话很多时拖慢
      const recent = out.slice(0, 300);
      await Promise.all(
        recent.map(async (s) => {
          const file = s.cwd!;
          try {
            const info = await peekSession(file);
            s.title = info.title;
            s.cwd = info.cwd;
          } catch {
            s.cwd = undefined;
          }
        }),
      );
      const norm = (p?: string) => p?.replace(/[\\/]+$/, '').toLowerCase();
      return cwd ? recent.filter((s) => norm(s.cwd) === norm(cwd)) : recent;
    },
    async remove(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error('非法会话 id');
      for (const dir of await fs.readdir(PROJECTS)) {
        const file = path.join(PROJECTS, dir, `${id}.jsonl`);
        if (await exists(file)) {
          await fs.unlink(file);
          // 新版本会在同名目录存放子代理/工具输出
          await fs.rm(path.join(PROJECTS, dir, id), { recursive: true, force: true });
          return;
        }
      }
      throw new Error('会话不存在');
    },
  },

  accounts: {
    async status() {
      const out: AccountInfo[] = [];
      const cred = path.join(CLAUDE_DIR, '.credentials.json');
      if (await exists(cred)) {
        out.push({ label: 'Claude 账号 (OAuth)', state: 'ok', detail: '已登录，凭据位于 ~/.claude/.credentials.json' });
      } else {
        out.push({ label: 'Claude 账号 (OAuth)', state: 'none', detail: '未检测到登录凭据' });
      }
      if (process.env.ANTHROPIC_API_KEY) out.push({ label: '环境变量 ANTHROPIC_API_KEY', state: 'ok', detail: '已在系统环境中设置' });
      return out;
    },
    loginCommand: () => ({ command: EXE(), args: ['/login'] }),
  },

  async usage() {
    const r = await run('npx', ['-y', 'ccusage@latest', 'daily'], { timeoutMs: 180_000, env: { NO_COLOR: '1', FORCE_COLOR: '0' } });
    const text = stripAnsi(r.stdout || r.stderr);
    if (r.timedOut) return '执行超时（首次运行需要下载 ccusage，请稍后重试）\n' + text;
    return text || '无输出';
  },
};
