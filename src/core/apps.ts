import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { IS_WIN } from './paths.js';

// =========================================================
//  桌面程序 / 原生二进制的通用辅助：
//   - 通过开始菜单快捷方式定位 exe（应对用户把程序装到非默认盘符）
//   - 读取 exe 文件版本
//   - 生成“复制 exe 到固定目录 + 加入用户 PATH”的离线安装脚本
// =========================================================

export function runPs(script: string, timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], {
      windowsHide: true,
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.on('close', () => {
      clearTimeout(t);
      resolve(out.trim());
    });
    child.on('error', () => {
      clearTimeout(t);
      resolve('');
    });
  });
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}

let shortcutCache: { at: number; map: Array<{ name: string; target: string }> } | null = null;

/** 解析开始菜单里所有 .lnk 的目标（结果缓存 60 秒） */
async function startMenuShortcuts(): Promise<Array<{ name: string; target: string }>> {
  if (!IS_WIN) return [];
  if (shortcutCache && Date.now() - shortcutCache.at < 60_000) return shortcutCache.map;
  const ps = `
$sh = New-Object -ComObject WScript.Shell
$dirs = @("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs")
$r = foreach ($l in (Get-ChildItem $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue)) {
  try { [pscustomobject]@{ name = $l.BaseName; target = $sh.CreateShortcut($l.FullName).TargetPath } } catch {}
}
@($r) | ConvertTo-Json -Compress`;
  let map: Array<{ name: string; target: string }> = [];
  try {
    const raw = await runPs(ps, 15_000);
    const parsed = raw ? JSON.parse(raw) : [];
    map = (Array.isArray(parsed) ? parsed : [parsed]).filter((x) => x?.target);
  } catch {
    map = [];
  }
  shortcutCache = { at: Date.now(), map };
  return map;
}

/**
 * 定位桌面程序 exe：先查默认安装位置，再按 exe 文件名匹配开始菜单快捷方式目标。
 */
export async function findAppExe(exeName: string, candidates: string[]): Promise<string | null> {
  for (const c of candidates) if (await isFile(c)) return c;
  const lower = exeName.toLowerCase();
  for (const s of await startMenuShortcuts()) {
    if (path.basename(s.target).toLowerCase() === lower && (await isFile(s.target))) return s.target;
  }
  return null;
}

const versionCache = new Map<string, string>();

/** 读取 exe 的 ProductVersion（按路径+修改时间缓存） */
export async function fileVersion(exe: string): Promise<string | undefined> {
  let key = exe;
  try {
    key += ':' + (await fs.stat(exe)).mtimeMs;
  } catch {
    return undefined;
  }
  if (versionCache.has(key)) return versionCache.get(key);
  const v = await runPs(`(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`);
  if (v) versionCache.set(key, v);
  return v || undefined;
}

/**
 * 生成离线安装脚本：把 exe 复制到 destDir/exeName，并确保 destDir 在用户 PATH 中。
 * 全程不联网。返回在新终端窗口执行的命令。
 */
export function copyExeInstall(file: string, destDir: string, exeName: string): { command: string; args: string[] } {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const dest = path.join(destDir, exeName);
  const script = [
    `$ErrorActionPreference = 'Stop'`,
    `$dst = ${q(destDir)}`,
    `New-Item -ItemType Directory -Force -Path $dst | Out-Null`,
    `Copy-Item -LiteralPath ${q(file)} -Destination ${q(dest)} -Force`,
    `Write-Host ('Copied to ' + ${q(dest)})`,
    `$p = [Environment]::GetEnvironmentVariable('Path', 'User')`,
    `if (-not (($p -split ';') -contains $dst)) { [Environment]::SetEnvironmentVariable('Path', (($p.TrimEnd(';') + ';' + $dst).TrimStart(';')), 'User'); Write-Host 'Added to user PATH (new terminals only)' }`,
    `& ${q(dest)} --version`,
  ].join('; ');
  return { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script] };
}

/** 执行官方 PowerShell 在线安装脚本（irm | iex） */
export function psInstaller(url: string): { command: string; args: string[] } {
  return { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `irm ${url} | iex`] };
}
