import path from 'node:path';
import type { AccountInfo, SessionInfo } from '../shared/types.js';
import { findAppExe } from '../core/apps.js';
import { run, which } from '../core/exec.js';
import { exists } from '../core/fsutil.js';
import { exeOverride } from '../core/overrides.js';
import { HOME } from '../core/paths.js';
import type { ToolAdapter } from './types.js';

// =========================================================
//  智谱 Z Code CLI（GLM 官方终端工具）
//
//  Z Code 桌面版内置了 CLI：<安装目录>\resources\glm\zcode.cjs
//  （.node-bundle-meta.json 标注 runtime=electron-node）。
//  运行方式：优先用系统 Node（>=20）执行；没有 Node 时用
//  ZCode.exe + ELECTRON_RUN_AS_NODE=1 作为 Node 运行时。
//
//  数据目录 ~/.zcode：
//   - v2/setting.json、v2/config.json（模型服务）、v2/credentials.json（登录凭据，不读取内容）
//   - cli/db/db.sqlite：会话与用量。官方未提供会话管理命令，这里只读查询，绝不写入。
//
//  Z Code 4.x 的打包变化（zcode.cjs 0.18）：
//   - 内置 Provider 配置移到了 resources\config\provider\zcode-builtin.json，
//     而 CLI 只在 <cjs目录>\provider 和 <cjs目录>\..\..\..\..\..\config\provider 下查找，
//     直接运行会报「无法定位 CLI ZCode Built-in Provider Config」。
//     CLI 支持用环境变量 ZCODE_BUILTIN_PROVIDER_CONFIG_FILE 指定该文件，这里自动设置。
//   - 全屏终端界面依赖的 @zcode/tui 包没有随桌面版打包，交互模式（含恢复会话）无法使用；
//     单次提问 --prompt、login、doctor 等命令不受影响。
// =========================================================

const CLI_ID = 'zcode-cli';
const DESKTOP_ID = 'zcode';
const ZCODE_HOME = path.join(HOME, '.zcode');
const DB_FILE = path.join(ZCODE_HOME, 'cli', 'db', 'db.sqlite');
const DEFAULT_EXE = path.join(process.env.LOCALAPPDATA ?? path.join(HOME, 'AppData', 'Local'), 'Programs', 'ZCode', 'ZCode.exe');

/** 定位 Z Code 桌面版 exe（覆盖路径 → 默认位置 → 开始菜单快捷方式） */
export async function findZcodeExe(): Promise<string | null> {
  const o = exeOverride(DESKTOP_ID);
  if (o && /\.exe$/i.test(o) && (await exists(o))) return o;
  return findAppExe('ZCode.exe', [DEFAULT_EXE]);
}

interface Runner {
  cjs: string;
  command: string;
  prefix: string[];
  env: Record<string, string | null>;
  via: 'node' | 'electron';
  /** 是否带有全屏终端界面（@zcode/tui） */
  tui: boolean;
}

const BUILTIN_ENV = 'ZCODE_BUILTIN_PROVIDER_CONFIG_FILE';

/** CLI 自己找不到内置 Provider 配置时，返回需要注入的环境变量 */
async function builtinProviderEnv(cjs: string): Promise<Record<string, string>> {
  if (process.env[BUILTIN_ENV]) return {};
  const dir = path.dirname(cjs);
  const own = [path.join(dir, 'provider', 'zcode-builtin.json'), path.resolve(dir, '../../../../../config/provider/zcode-builtin.json')];
  for (const f of own) if (await exists(f)) return {};
  const moved = path.resolve(dir, '../config/provider/zcode-builtin.json');
  return (await exists(moved)) ? { [BUILTIN_ENV]: moved } : {};
}

/** 按 Node 模块解析规则，从 cjs 所在目录向上查找 node_modules/@zcode/tui */
async function hasTui(cjs: string): Promise<boolean> {
  let dir = path.dirname(cjs);
  for (;;) {
    if (await exists(path.join(dir, 'node_modules', '@zcode', 'tui', 'package.json'))) return true;
    const up = path.dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}

const NO_TUI_MSG =
  '当前 Z Code 桌面版内置的 CLI 没有附带终端界面组件（@zcode/tui），无法在终端中交互使用（包括恢复会话）。' +
  '请使用 Z Code 桌面版；或在 Claude Code / opencode 方案中选择「智谱 GLM Coding Plan」模型服务来使用 GLM。' +
  '单次提问仍可用：在方案的额外参数中加入 --prompt "你的问题"。';

let nodeOk: boolean | null = null;
async function systemNodeUsable(): Promise<boolean> {
  if (nodeOk !== null) return nodeOk;
  if (!(await which('node'))) return (nodeOk = false);
  const r = await run('node', ['-p', 'process.versions.node.split(".")[0]'], { timeoutMs: 8000 });
  return (nodeOk = Number(r.stdout.trim()) >= 20);
}

/** 解析 zcode.cjs 位置与运行方式；CLI 也可单独覆盖为某个 zcode.cjs 或 ZCode.exe */
async function resolveRunner(): Promise<Runner | null> {
  let cjs: string | null = null;
  let zexe: string | null = null;
  const o = exeOverride(CLI_ID);
  if (o && /\.(c?js|mjs)$/i.test(o)) cjs = o;
  else if (o && /\.exe$/i.test(o)) zexe = o;
  zexe ??= await findZcodeExe();
  if (!cjs && zexe) cjs = path.join(path.dirname(zexe), 'resources', 'glm', 'zcode.cjs');
  if (!cjs || !(await exists(cjs))) return null;
  const env = await builtinProviderEnv(cjs);
  const tui = await hasTui(cjs);
  if (await systemNodeUsable()) return { cjs, command: 'node', prefix: [cjs], env, via: 'node', tui };
  if (zexe) return { cjs, command: zexe, prefix: [cjs], env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, via: 'electron', tui };
  return null;
}


type Db = { prepare(sql: string): { all(...p: unknown[]): Record<string, unknown>[] }; close(): void };

/** 只读打开 Z Code 的 SQLite（需要 Node 22.5+ 的 node:sqlite） */
async function openDb(): Promise<Db> {
  if (!(await exists(DB_FILE))) throw new Error('尚无 Z Code 会话数据');
  let mod: { DatabaseSync: new (f: string, o: { readOnly: boolean }) => Db };
  try {
    mod = (await import('node:sqlite')) as unknown as typeof mod;
  } catch {
    throw new Error('读取 Z Code 会话需要 Node.js 22.5 或更高版本');
  }
  return new mod.DatabaseSync(DB_FILE, { readOnly: true });
}

export const zcodeCli: ToolAdapter = {
  id: CLI_ID,
  name: 'Z Code CLI',
  kind: 'cli',
  command: 'zcode',
  description: '智谱官方 GLM 终端编程工具（随 Z Code 桌面版提供）；使用智谱 / Z.AI 账号或 Coding Plan',
  homepage: 'https://zcode-ai.com',
  // 模型服务在 Z Code 内部管理（bigmodel / zai / Coding Plan），不接受外部注入
  protocols: [],
  defaultUseProxy: false,

  async detect() {
    const r = await resolveRunner();
    if (!r) {
      const zexe = await findZcodeExe();
      return { installed: false, error: zexe ? `Z Code 已安装，但未找到 ${path.join(path.dirname(zexe), 'resources', 'glm', 'zcode.cjs')}` : undefined };
    }
    const v = await run(r.command, [...r.prefix, '--version'], { timeoutMs: 20_000, env: r.env });
    return {
      installed: v.code === 0,
      path: `${r.cjs}（${r.via === 'node' ? '系统 Node' : 'ZCode.exe 内置运行时'}）`,
      version: v.stdout.trim().split(/\s+/).pop() || undefined,
      error: v.code ? v.stderr.trim() : r.tui ? undefined : NO_TUI_MSG,
    };
  },

  // 离线：运行 Z Code 桌面版安装包（ZCode-x.y.z-win-x64.exe），CLI 随之安装
  localInstallTypes: ['.exe'],

  async buildLaunch(ctx) {
    const r = await resolveRunner();
    if (!r) throw new Error('未找到 Z Code CLI');
    const extra = ctx.plan?.args ?? [];
    const oneShot = extra.some((a) => a === '-p' || a === '--prompt' || a.startsWith('--prompt='));
    if (!r.tui && !oneShot) throw new Error(NO_TUI_MSG);
    const args = [...r.prefix];
    if (ctx.resumeId) args.push('--resume', ctx.resumeId);
    else if (ctx.continueLast) args.push('--continue');
    const mode = ctx.plan?.options?.zcodeMode;
    if (typeof mode === 'string' && mode) args.push('--mode', mode);
    args.push(...extra);
    return { command: r.command, args, env: r.env };
  },

  skillDirs: () => [{ path: path.join(HOME, '.agents', 'skills'), source: '实测（zcode skills list）' }],

  configFiles: () => [
    { id: 'setting', label: '设置 setting.json（与桌面版共用）', path: path.join(ZCODE_HOME, 'v2', 'setting.json'), format: 'json' },
    { id: 'config', label: '模型服务 config.json（可能含密钥）', path: path.join(ZCODE_HOME, 'v2', 'config.json'), format: 'json' },
  ],

  sessions: {
    async list({ cwd }) {
      const db = await openDb();
      try {
        const rows = db
          .prepare(
            `select id, title, directory, time_updated, time_created from session
             where parent_id is null and time_archived is null
             order by time_updated desc limit 500`,
          )
          .all();
        const norm = (p?: string) => p?.replace(/[\\/]+$/, '').toLowerCase();
        return rows
          .map(
            (x): SessionInfo => ({
              id: String(x.id),
              title: String(x.title || '(无标题)').replace(/\s+/g, ' ').slice(0, 120),
              cwd: x.directory ? String(x.directory) : undefined,
              updated: Number(x.time_updated),
              created: Number(x.time_created),
            }),
          )
          .filter((s) => !cwd || norm(s.cwd) === norm(cwd));
      } finally {
        db.close();
      }
    },
    // 不提供 remove：Z Code 没有公开的删除接口，不直接改它的数据库
  },

  accounts: {
    async status() {
      const out: AccountInfo[] = [];
      const has = await exists(path.join(ZCODE_HOME, 'v2', 'credentials.json'));
      out.push({
        label: '智谱 / Z.AI 账号',
        state: has ? 'ok' : 'none',
        detail: has ? '已保存登录凭据（~/.zcode/v2/credentials.json）' : '未检测到登录凭据',
      });
      return out;
    },
    // 国内用户默认登录智谱开放平台（bigmodel）；Z.AI 国际版请在终端执行 zcode login zai
    async loginCommand() {
      const r = await resolveRunner();
      if (!r) throw new Error('未找到 Z Code CLI');
      return { command: r.command, args: [...r.prefix, 'login', 'bigmodel'], env: r.env };
    },
  },

  async usage() {
    const db = await openDb();
    try {
      const since = Date.now() - 30 * 86_400_000;
      const rows = db
        .prepare(
          `select date(started_at / 1000, 'unixepoch', 'localtime') as day, model_id as model,
                  count(*) as calls,
                  coalesce(sum(input_tokens), 0) as input, coalesce(sum(output_tokens), 0) as output,
                  coalesce(sum(cache_read_input_tokens), 0) as cache_read
           from model_usage where started_at >= ? group by day, model order by day desc, model`,
        )
        .all(since);
      if (!rows.length) return '最近 30 天没有用量记录';
      const fmt = (n: unknown) => Number(n).toLocaleString('en-US');
      const head = ['日期', '模型', '调用', '输入 tokens', '输出 tokens', '缓存读取'];
      const body = rows.map((r) => [String(r.day), String(r.model), fmt(r.calls), fmt(r.input), fmt(r.output), fmt(r.cache_read)]);
      const w = head.map((h, i) => Math.max(h.length + 2, ...body.map((b) => b[i].length)));
      const line = (cols: string[]) => cols.map((c, i) => (i < 2 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ');
      return ['Z Code 最近 30 天用量（来自本地 db.sqlite，只读）', '', line(head), w.map((n) => '-'.repeat(n)).join('  '), ...body.map(line)].join('\n');
    } finally {
      db.close();
    }
  },
};
