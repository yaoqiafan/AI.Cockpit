import { spawn } from 'node:child_process';
import { IS_WIN } from './paths.js';

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string | null | undefined>;
  timeoutMs?: number;
  input?: string;
}

/** 合并环境变量：值为 null 表示删除该变量（Windows 下大小写不敏感） */
export function mergeEnv(extra?: Record<string, string | null | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (!extra) return env;
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) continue;
    if (IS_WIN) {
      for (const existing of Object.keys(env)) {
        if (existing.toUpperCase() === k.toUpperCase()) delete env[existing];
      }
    }
    if (v === null) delete env[k];
    else env[k] = v;
  }
  return env;
}

/**
 * 为 cmd.exe 引用单个参数。
 * 双引号内 & | < > ^ 不会被 cmd 解释；内部双引号按 MSVCRT 规则转义为 \"。
 */
export function quoteCmdArg(arg: string): string {
  if (arg === '') return '""';
  if (!/[\s"&|<>^()%!,;=]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === '\\') {
      backslashes++;
      continue;
    }
    if (ch === '"') {
      out += '\\'.repeat(backslashes * 2 + 1) + '"';
    } else {
      out += '\\'.repeat(backslashes) + ch;
    }
    backslashes = 0;
  }
  out += '\\'.repeat(backslashes * 2) + '"';
  return out;
}

/**
 * 生成可安全交给 cmd.exe 解析的命令行。
 * 先按 MSVCRT 规则引用参数（目标程序看到的参数正确），再按 cmd 自己的规则
 * 处理：cmd 不认识 \" 转义，遇到每个 " 都会切换引号状态，因此对处于
 * “cmd 视角的引号外”的元字符加 ^ 转义，避免 & | < > 被当成管道/重定向。
 */
export function buildCmdLine(command: string, args: string[]): string {
  const line = [command, ...args].map(quoteCmdArg).join(' ');
  let out = '';
  let inQuote = false;
  for (const ch of line) {
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && '&|<>^()'.includes(ch)) out += '^';
    out += ch;
  }
  return out;
}

/**
 * 运行命令并收集输出。
 * Windows 下统一经 cmd.exe 执行：npm 全局命令是 .cmd shim，
 * Node 20+ 出于安全原因不允许不经 shell 直接 spawn .cmd。
 */
export function run(command: string, args: string[] = [], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    const env = mergeEnv(opts.env);
    const child = IS_WIN
      ? spawn('cmd.exe', ['/d', '/s', '/c', `"${buildCmdLine(command, args)}"`], {
          cwd: opts.cwd,
          env,
          windowsVerbatimArguments: true,
          windowsHide: true,
        })
      : spawn(command, args, { cwd: opts.cwd, env });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d) => (stdout += d));
    child.stderr?.on('data', (d) => (stderr += d));

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, opts.timeoutMs ?? 30_000);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(err), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });

    if (opts.input !== undefined) {
      child.stdin?.end(opts.input);
    } else {
      child.stdin?.end();
    }
  });
}

const whichCache = new Map<string, string | null>();

/** 查找可执行文件路径（优先 .exe，其次 .cmd） */
export async function which(name: string, fresh = false): Promise<string | null> {
  if (!fresh && whichCache.has(name)) return whichCache.get(name)!;
  const r = IS_WIN ? await run('where', [name], { timeoutMs: 5000 }) : await run('which', [name], { timeoutMs: 5000 });
  let found: string | null = null;
  if (r.code === 0) {
    const lines = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    found =
      lines.find((l) => /\.exe$/i.test(l)) ??
      lines.find((l) => /\.(cmd|bat)$/i.test(l)) ??
      lines[0] ??
      null;
  }
  whichCache.set(name, found);
  return found;
}

export function clearWhichCache(): void {
  whichCache.clear();
}
