/**
 * 服务进程管理：后台启动 / 停止 / 状态 / 开机自启。
 *
 * - 后台服务是一个脱离控制台的 node 进程（`cli.js ui --background`），输出写入日志文件。
 * - 运行中的实例信息写在 runtime/server.json（端口、token、pid…），所有管理命令都基于它。
 * - 开机自启：HKCU\...\Run 中写入 `wscript.exe autostart.js`，由 JScript 以隐藏窗口执行 `cli.js start`，
 *   避免直接运行 node.exe 时闪出控制台窗口。
 */
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, writeFileAtomic } from './fsutil.js';
import { APP_DIR, IS_WIN, RUNTIME_DIR, SERVER_FILE } from './paths.js';

export const LOG_DIR = path.join(APP_DIR, 'logs');
export const LOG_FILE = path.join(LOG_DIR, 'server.log');
const TOKEN_FILE = path.join(RUNTIME_DIR, 'token');
const AUTOSTART_SCRIPT = path.join(APP_DIR, 'autostart.js');
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_VALUE = 'AICockpit';

export interface ServerInfo {
  port: number;
  token: string;
  pid: number;
  /** 启动时间（ms） */
  startedAt?: number;
  version?: string;
  /** foreground：在控制台窗口中运行；background：后台无窗口运行 */
  mode?: 'foreground' | 'background';
}

/** CLI 入口：构建后为 dist/cli.js；开发时（tsx）为 src/cli.ts，需带上 tsx 的 execArgv */
const here = path.dirname(fileURLToPath(import.meta.url));
export const CLI_PATH = fs.existsSync(path.join(here, '..', 'cli.js')) ? path.join(here, '..', 'cli.js') : path.join(here, '..', 'cli.ts');

function nodeArgs(args: string[]): string[] {
  return [...(CLI_PATH.endsWith('.ts') ? process.execArgv : []), CLI_PATH, ...args];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ================= token =================

/** 持久化的访问令牌：重启服务后已打开的网页无需重新授权 */
export async function getToken(): Promise<string> {
  try {
    const t = (await fsp.readFile(TOKEN_FILE, 'utf8')).trim();
    if (/^[0-9a-f]{32,}$/.test(t)) return t;
  } catch {
    /* 首次生成 */
  }
  const t = crypto.randomBytes(24).toString('hex');
  await writeFileAtomic(TOKEN_FILE, t);
  return t;
}

// ================= 运行状态 =================

export async function readServerFile(): Promise<ServerInfo | null> {
  try {
    return JSON.parse(await fsp.readFile(SERVER_FILE, 'utf8')) as ServerInfo;
  } catch {
    return null;
  }
}

/** 已有实例在运行时返回其信息 */
export async function findRunningServer(): Promise<ServerInfo | null> {
  const info = await readServerFile();
  if (!info) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/ping`, {
      headers: { 'x-cockpit-token': info.token },
      signal: AbortSignal.timeout(1500),
    });
    return res.ok ? info : null;
  } catch {
    return null;
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs: number, stepMs = 250): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await cond()) return true;
    await sleep(stepMs);
  }
  return cond();
}

// ================= 启动 / 停止 =================

/** 由服务进程自身调用：删除 server.json（仅当仍指向本进程）后结束进程 */
export async function shutdown(): Promise<never> {
  const cur = await readServerFile();
  if (cur?.pid === process.pid) await fsp.rm(SERVER_FILE, { force: true });
  process.exit(0);
}

/** 日志超过 1 MB 时轮转为 server.old.log */
async function rotateLog(): Promise<void> {
  await ensureDir(LOG_DIR);
  try {
    if ((await fsp.stat(LOG_FILE)).size > 1 << 20) await fsp.rename(LOG_FILE, path.join(LOG_DIR, 'server.old.log'));
  } catch {
    /* 不存在 */
  }
}

export async function tailLog(lines = 200): Promise<string> {
  try {
    const text = await fsp.readFile(LOG_FILE, 'utf8');
    return text.split(/\r?\n/).slice(-lines - 1).join('\n');
  } catch {
    return '';
  }
}

/**
 * 在后台启动服务（无窗口），等待其就绪后返回实例信息。
 * @param afterPid 先等待该进程退出（用于网页端「重启」：旧进程退出后再启动新进程）
 */
export async function startBackground(opts: { port?: number; afterPid?: number } = {}): Promise<{ info: ServerInfo; already: boolean }> {
  if (opts.afterPid) await waitFor(() => !pidAlive(opts.afterPid!), 15000);
  const running = await findRunningServer();
  if (running) return { info: running, already: true };

  await rotateLog();
  const fd = fs.openSync(LOG_FILE, 'a');
  fs.writeSync(fd, `\n===== ${new Date().toLocaleString()} 启动后台服务 =====\n`);
  const args = ['ui', '--no-open', '--background'];
  if (opts.port) args.push('--port', String(opts.port));
  const child = spawn(process.execPath, nodeArgs(args), {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
    cwd: APP_DIR,
  });
  let exited: number | null = null;
  child.on('exit', (code) => (exited = code ?? -1));
  child.unref();
  fs.closeSync(fd);

  let info: ServerInfo | null = null;
  await waitFor(async () => {
    if (exited !== null) return true;
    const cur = await findRunningServer();
    if (cur && cur.pid === child.pid) info = cur;
    return !!info;
  }, 20000);
  if (!info) {
    const tail = (await tailLog(15)).trim();
    throw new Error(`后台服务启动失败${exited !== null ? `（退出码 ${exited}）` : '（超时）'}${tail ? `\n${tail}` : ''}\n日志：${LOG_FILE}`);
  }
  return { info, already: false };
}

/** 停止正在运行的服务：先请求其自行退出，超时再强制结束 */
export async function stopServer(): Promise<ServerInfo | null> {
  const info = await readServerFile();
  if (!info || !pidAlive(info.pid)) {
    await fsp.rm(SERVER_FILE, { force: true });
    return null;
  }
  try {
    await fetch(`http://127.0.0.1:${info.port}/api/server/stop`, {
      method: 'POST',
      headers: { 'x-cockpit-token': info.token },
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    /* 服务无响应，下面强制结束 */
  }
  if (!(await waitFor(() => !pidAlive(info.pid), 5000))) {
    try {
      process.kill(info.pid);
    } catch {
      /* 已退出 */
    }
    await waitFor(() => !pidAlive(info.pid), 3000);
  }
  await fsp.rm(SERVER_FILE, { force: true });
  return info;
}

/** 由正在运行的服务调用：拉起一个辅助进程，等本进程退出后在后台重新启动 */
export function spawnRestartHelper(port: number): void {
  const child = spawn(process.execPath, nodeArgs(['start', '--after', String(process.pid), '--port', String(port)]), {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    cwd: APP_DIR,
  });
  child.unref();
}

// ================= 开机自启（Windows） =================

function reg(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true, encoding: 'utf8' }, (err, stdout) => resolve({ ok: !err, out: stdout ?? '' }));
  });
}

function autostartCommand(): string {
  const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
  return `"${wscript}" //B //Nologo //E:JScript "${AUTOSTART_SCRIPT}"`;
}

/** 生成 JScript 启动器：以隐藏窗口运行 `node cli.js start`；node 或 cli 不存在（已卸载）时什么也不做 */
async function writeAutostartScript(): Promise<void> {
  const node = process.execPath;
  const cmd = `"${node}" ${nodeArgs(['start'])
    .map((a) => `"${a}"`)
    .join(' ')}`;
  const js = [
    '// AICockpit 开机自启启动器（由 aicockpit-go 生成，请勿手动修改）',
    'var fso = new ActiveXObject("Scripting.FileSystemObject");',
    `if (fso.FileExists(${JSON.stringify(node)}) && fso.FileExists(${JSON.stringify(CLI_PATH)})) {`,
    `  new ActiveXObject("WScript.Shell").Run(${JSON.stringify(cmd)}, 0, false);`,
    '}',
    '',
  ].join('\r\n');
  await ensureDir(APP_DIR);
  // wscript 按系统 ANSI 代码页读取无 BOM 的脚本，用 UTF-16LE + BOM 保证中文路径正确
  await fsp.writeFile(AUTOSTART_SCRIPT, '\ufeff' + js, 'utf16le');
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  /** 注册表中的命令与当前程序不一致（例如程序被移动过） */
  stale?: boolean;
  command?: string;
}

export async function autostartStatus(): Promise<AutostartStatus> {
  if (!IS_WIN) return { supported: false, enabled: false };
  const r = await reg(['query', RUN_KEY, '/v', RUN_VALUE]);
  if (!r.ok) return { supported: true, enabled: false };
  const m = /REG_\w+\s+(.+)$/m.exec(r.out);
  const command = m?.[1].trim();
  let stale = command !== autostartCommand();
  if (!stale) {
    // 启动器内容也要指向当前的 node / cli
    try {
      const buf = await fsp.readFile(AUTOSTART_SCRIPT);
      const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
      stale = !text.includes(JSON.stringify(CLI_PATH)) || !text.includes(JSON.stringify(process.execPath));
    } catch {
      stale = true;
    }
  }
  return { supported: true, enabled: true, stale, command };
}

export async function setAutostart(enabled: boolean): Promise<AutostartStatus> {
  if (!IS_WIN) throw new Error('开机自启目前仅支持 Windows');
  if (enabled) {
    await writeAutostartScript();
    const r = await reg(['add', RUN_KEY, '/v', RUN_VALUE, '/t', 'REG_SZ', '/d', autostartCommand(), '/f']);
    if (!r.ok) throw new Error('写入注册表失败（HKCU\\...\\Run）');
  } else {
    await reg(['delete', RUN_KEY, '/v', RUN_VALUE, '/f']);
    await fsp.rm(AUTOSTART_SCRIPT, { force: true });
  }
  return autostartStatus();
}

/** 已开启自启但路径过期（升级 Node、移动目录）时自动修正 */
export async function refreshAutostartIfStale(): Promise<void> {
  try {
    const s = await autostartStatus();
    if (s.enabled && s.stale) await setAutostart(true);
  } catch {
    /* 忽略 */
  }
}

