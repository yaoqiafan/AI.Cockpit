import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildCmdLine, mergeEnv, refreshPath } from './exec.js';
import { IS_WIN, RUNTIME_DIR } from './paths.js';
import { ensureDir } from './fsutil.js';

export interface TerminalSpec {
  title: string;
  cwd: string;
  command: string;
  args: string[];
  /** 注入的环境变量，null 表示删除 */
  env?: Record<string, string | null>;
  /** 进程退出后是否保留窗口 */
  keepOpen?: boolean;
}

/**
 * 在新的控制台窗口中运行命令。
 *
 * 做法：生成一个临时 .cmd 脚本，再用 `start` 打开新窗口执行它。
 * 不用 wt.exe：wt 会把新标签页交给已存在的 Windows Terminal 进程，
 * 子进程拿到的是那个进程的环境变量，注入的代理/密钥会丢失。
 * `start` 新开的控制台继承本进程环境；Win11 若默认终端设为 WT，
 * 也会以 handoff 方式接管，环境变量同样保留。
 *
 * 密钥只通过环境变量传递，不写入脚本文件。
 */
export async function openTerminal(spec: TerminalSpec): Promise<void> {
  if (!IS_WIN) throw new Error('当前仅支持 Windows');
  await ensureDir(RUNTIME_DIR);
  await refreshPath();
  const script = path.join(RUNTIME_DIR, `launch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.cmd`);
  const safeTitle = spec.title.replace(/[&|<>^%"]/g, ' ');
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    `title ${safeTitle}`,
    // 批处理文件里 % 需写成 %% 才是字面量
    `cd /d "${spec.cwd.replace(/%/g, '%%')}"`,
    buildCmdLine(spec.command, spec.args).replace(/%/g, '%%'),
  ];
  if (spec.keepOpen !== false) {
    lines.push('echo.', 'echo [aicockpit] process exited with code %ERRORLEVEL%. Press any key to close.', 'pause >nul');
  }
  // 脚本执行完后自删（`(goto)` 技巧让 cmd 在删除自身后不报错）
  lines.push('(goto) 2>nul & del "%~f0"');
  await fs.writeFile(script, lines.join('\r\n') + '\r\n', 'utf8');

  const child = spawn('cmd.exe', ['/d', '/c', `start "${safeTitle}" "${script}"`], {
    env: mergeEnv(spec.env),
    cwd: spec.cwd,
    detached: true,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
    windowsHide: true,
  });
  child.unref();
}

/** 用系统默认浏览器打开 URL */
export function openBrowser(url: string): void {
  if (IS_WIN) {
    spawn('cmd.exe', ['/d', '/c', `start "" "${url}"`], {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
      windowsHide: true,
    }).unref();
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

/** 弹出 Windows 文件夹选择对话框 */
export function pickFolder(): Promise<string | null> {
  return new Promise((resolve) => {
    const ps = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.FolderBrowserDialog
$f.Description = 'Select workspace folder'
$f.ShowNewFolderButton = $true
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
if ($f.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($f.SelectedPath) }
$owner.Dispose()
`;
    // 后台服务没有控制台，PowerShell 会新建一个控制台窗口；-WindowStyle Hidden 将其隐藏（对话框本身不受影响）
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: false });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.on('close', () => resolve(out.trim() || null));
    child.on('error', () => resolve(null));
  });
}

/**
 * 弹出 Windows 文件选择对话框。
 * @param exts 允许的扩展名，如 ['.tgz', '.exe']；为空则不过滤
 */
export function pickFile(exts: string[] = [], title = 'Select file'): Promise<string | null> {
  const patterns = exts.filter((e) => /^\.[\w.]+$/.test(e)).map((e) => `*${e}`);
  const filter = patterns.length ? `Supported (${patterns.join(';')})|${patterns.join(';')}|All files (*.*)|*.*` : 'All files (*.*)|*.*';
  return new Promise((resolve) => {
    const ps = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '${title.replace(/'/g, "''")}'
$d.Filter = '${filter}'
$d.CheckFileExists = $true
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.FileName) }
$owner.Dispose()
`;
    // 后台服务没有控制台，PowerShell 会新建一个控制台窗口；-WindowStyle Hidden 将其隐藏（对话框本身不受影响）
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: false });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.on('close', () => resolve(out.trim() || null));
    child.on('error', () => resolve(null));
  });
}

/** 直接启动 GUI 程序（不开控制台窗口），继承注入的环境变量 */
export async function spawnDetached(spec: { command: string; args: string[]; cwd: string; env?: Record<string, string | null> }): Promise<void> {
  await refreshPath();
  const child = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: mergeEnv(spec.env),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.on('error', () => {});
  child.unref();
}
