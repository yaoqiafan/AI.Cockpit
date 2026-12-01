import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AccountInfo, SessionInfo } from '../shared/types.js';
import { copyExeInstall, psInstaller } from '../core/apps.js';
import { run } from '../core/exec.js';
import { exists, readText, stripAnsi, writeFileAtomic } from '../core/fsutil.js';
import { exe, locate } from '../core/overrides.js';
import { HOME, RUNTIME_DIR } from '../core/paths.js';
import { manifestLatest } from '../core/versions.js';
import type { ToolAdapter } from './types.js';

// =========================================================
//  Google Antigravity CLI（命令 agy，取代了 Gemini CLI）
//  事实来源：agy --help（v1.5.x）与 antigravity.google/docs/cli
//   - 安装到 %LOCALAPPDATA%\agy\bin\agy.exe，自带 `agy update`
//   - 配置 ~/.gemini/antigravity-cli/settings.json；MCP ~/.gemini/config/mcp_config.json
//   - `--settings <json|file>` 仅对本次会话生效、不落盘 → 方案注入用它，不改用户配置
//   - 会话：`agy conversations list/clean`；工作目录记录在 cache/conversation_metadata.json
//   - 登录凭据在 Windows 凭据管理器；API Key 模式需 modelProvider=gemini + GEMINI_API_KEY
// =========================================================

const ID = 'antigravity-cli';
const EXE = () => exe(ID, 'agy');
const AGY_DIR = path.join(HOME, '.gemini', 'antigravity-cli');
const SETTINGS = path.join(AGY_DIR, 'settings.json');
const META = path.join(AGY_DIR, 'cache', 'conversation_metadata.json');
const BIN_DIR = path.join(process.env.LOCALAPPDATA ?? path.join(HOME, 'AppData', 'Local'), 'agy', 'bin');
const DEFAULT_GEMINI_BASE = 'https://generativelanguage.googleapis.com';

function sizeToBytes(s: string): number {
  const m = /^([\d.]+)\s*(B|KB|MB|GB)$/i.exec(s.trim());
  if (!m) return 0;
  const mul = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 }[m[2].toUpperCase() as 'B'] ?? 1;
  return Math.round(parseFloat(m[1]) * mul);
}

interface MetaEntry {
  is_internal?: boolean;
  last_modified_time?: string;
  summary?: { Title?: string; Preview?: string; UpdatedAt?: string; WorkspaceURIs?: string[] };
}

async function readMeta(): Promise<Record<string, MetaEntry>> {
  try {
    const o = JSON.parse(await readText(META)) as { conversations?: Record<string, MetaEntry> };
    return o.conversations ?? {};
  } catch {
    return {};
  }
}

function uriToPath(u?: string): string | undefined {
  if (!u) return undefined;
  try {
    return u.startsWith('file:') ? fileURLToPath(u) : u;
  } catch {
    return undefined;
  }
}

export const antigravityCli: ToolAdapter = {
  id: ID,
  name: 'Antigravity CLI',
  kind: 'cli',
  command: 'agy',
  description: 'Google 官方终端编程工具（agy，取代 Gemini CLI）；可用 Google 账号或 Gemini API Key',
  homepage: 'https://antigravity.google/docs/cli',
  protocols: ['gemini'],
  defaultUseProxy: true,

  async detect() {
    const p = await locate(ID, 'agy', [path.join(BIN_DIR, 'agy.exe')]);
    if (!p) return { installed: false };
    const r = await run(EXE(), ['--version'], { timeoutMs: 15000 });
    return { installed: true, path: p, version: r.stdout.trim().split(/\s+/).pop() || undefined, error: r.code ? r.stderr.trim() : undefined };
  },

  installCommand: () => psInstaller('https://antigravity.google/cli/install.ps1'),
  updateCommand: () => ({ command: EXE(), args: ['update'] }),
  // 与官方安装脚本 install.ps1 使用的清单相同
  latestVersion: () =>
    manifestLatest(`https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_${process.arch === 'arm64' ? 'arm64' : 'amd64'}.json`),

  // 离线：在已安装的电脑上拷贝 %LOCALAPPDATA%\agy\bin\agy.exe
  localInstallTypes: ['.exe'],
  localInstall: (file) => copyExeInstall(file, BIN_DIR, 'agy.exe'),

  async buildLaunch(ctx) {
    const args: string[] = [];
    const env: Record<string, string | null> = {};
    const notes: string[] = [];
    const p = ctx.provider;
    if (p) {
      const base = p.endpoints.gemini;
      if (!base) throw new Error(`模型服务「${p.name}」没有 Gemini 兼容端点，不能用于 Antigravity CLI`);
      // --settings 只对本次会话生效、不写回 settings.json
      const file = path.join(RUNTIME_DIR, `agy-settings-${ctx.plan?.id ?? 'default'}.json`);
      await writeFileAtomic(file, JSON.stringify({ modelProvider: 'gemini' }, null, 2));
      args.push('--settings', file);
      if (ctx.apiKey) env.GEMINI_API_KEY = ctx.apiKey;
      if (base.replace(/\/+$/, '') !== DEFAULT_GEMINI_BASE) env.GOOGLE_GEMINI_BASE_URL = base;
      notes.push(`模型服务: ${p.name}（API Key 模式）`);
    }
    if (ctx.plan?.model) args.push('--model', ctx.plan.model);
    if (ctx.resumeId) args.push('--conversation', ctx.resumeId);
    else if (ctx.continueLast) args.push('--continue');
    if (ctx.plan?.options?.skipPermissions) args.push('--dangerously-skip-permissions');
    args.push(...(ctx.plan?.args ?? []));
    return { command: EXE(), args, env, notes };
  },

  async checkPlan(ctx) {
    const w: string[] = [];
    if (ctx.provider && !ctx.apiKey) w.push(`模型服务「${ctx.provider.name}」未设置 API Key（Antigravity CLI 只从 GEMINI_API_KEY 读取）`);
    return w;
  },

  skillDirs: () => [{ path: path.join(HOME, '.gemini', 'config', 'skills'), source: 'agy 内置说明：全局配置 ~/.gemini/config' }],

  configFiles: () => [
    { id: 'settings', label: '全局设置 settings.json', path: SETTINGS, format: 'json' },
    { id: 'mcp', label: 'MCP 服务器 mcp_config.json', path: path.join(HOME, '.gemini', 'config', 'mcp_config.json'), format: 'json' },
    { id: 'hooks', label: 'Hooks hooks.json', path: path.join(HOME, '.gemini', 'config', 'hooks.json'), format: 'json' },
  ],

  sessions: {
    async list({ cwd }) {
      const r = await run(EXE(), ['conversations', 'list', '--limit', '0', '--sort', 'age'], { timeoutMs: 30_000, env: { NO_COLOR: '1' } });
      if (r.code !== 0) throw new Error(stripAnsi(r.stderr || r.stdout).trim() || 'agy conversations list 失败');
      const meta = await readMeta();
      const out: SessionInfo[] = [];
      // 行格式：<uuid>  <size>  <YYYY-MM-DD HH:MM>  <status>  <title>
      const re = /^([0-9a-f]{8}-[0-9a-f-]{27})\s+([\d.]+\s*[KMG]?B)\s+(\d{4}-\d\d-\d\d \d\d:\d\d)\s+(\S+)\s+(.*)$/i;
      for (const line of stripAnsi(r.stdout).split(/\r?\n/)) {
        const m = re.exec(line.trim());
        if (!m) continue;
        const [, id, size, modified, , rawTitle] = m;
        const s = meta[id]?.summary;
        const title = rawTitle.trim() !== '(untitled)' ? rawTitle.trim() : s?.Title || s?.Preview || '(无标题)';
        const updated = Date.parse(s?.UpdatedAt ?? '') || Date.parse(modified.replace(' ', 'T')) || 0;
        out.push({ id, title: title.replace(/\s+/g, ' ').slice(0, 120), updated, size: sizeToBytes(size), cwd: uriToPath(s?.WorkspaceURIs?.[0]) });
      }
      out.sort((a, b) => b.updated - a.updated);
      const norm = (p?: string) => p?.replace(/[\\/]+$/, '').toLowerCase();
      return cwd ? out.filter((s) => norm(s.cwd) === norm(cwd)) : out;
    },
    async remove(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('非法会话 id');
      const r = await run(EXE(), ['conversations', 'clean', '--yes', id], { timeoutMs: 30_000, env: { NO_COLOR: '1' } });
      if (r.code !== 0) throw new Error(stripAnsi(r.stderr || r.stdout).trim() || '删除失败');
    },
  },

  accounts: {
    async status() {
      const out: AccountInfo[] = [];
      let apiKeyMode = false;
      try {
        const s = JSON.parse(await readText(SETTINGS)) as { modelProvider?: string };
        apiKeyMode = s.modelProvider === 'gemini';
      } catch {
        /* 无配置 */
      }
      if (apiKeyMode) {
        out.push({
          label: 'Gemini API Key 模式',
          state: process.env.GEMINI_API_KEY ? 'ok' : 'none',
          detail: process.env.GEMINI_API_KEY ? 'settings.json 中 modelProvider=gemini，且系统已设置 GEMINI_API_KEY' : 'modelProvider=gemini，但系统环境中没有 GEMINI_API_KEY',
        });
      } else {
        out.push({
          label: 'Google 账号',
          state: (await exists(path.join(HOME, '.gemini', 'jetski-standalone-oauth-token'))) ? 'ok' : 'unknown',
          detail: '凭据保存在 Windows 凭据管理器；首次运行 agy 会打开浏览器登录，退出登录请在 agy 中执行 /logout',
        });
      }
      return out;
    },
    // 未登录时直接运行 agy 即会打开浏览器授权
    loginCommand: () => ({ command: EXE(), args: [] }),
  },

  async listModels() {
    const r = await run(EXE(), ['models'], { timeoutMs: 30_000, env: { NO_COLOR: '1' } });
    return stripAnsi(r.stdout)
      .split(/\r?\n/)
      .map((l) => l.split('\t')[0].trim())
      .filter((s) => /^[a-z0-9][\w.-]+$/i.test(s));
  },
};
