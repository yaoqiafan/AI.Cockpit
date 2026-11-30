import { spawn } from 'node:child_process';
import { IS_WIN } from './paths.js';

// =========================================================
//  密钥加密：Windows 用 DPAPI（CurrentUser 作用域，只有当前
//  Windows 账号能解密）；其他平台退化为 base64（仅防肉眼）。
//  明文经 stdin 传给 PowerShell，不出现在命令行参数里。
// =========================================================

const PS_PROTECT = `
Add-Type -AssemblyName System.Security
$in = [Console]::In.ReadToEnd()
$b = [Text.Encoding]::UTF8.GetBytes($in)
$e = [Security.Cryptography.ProtectedData]::Protect($b, $null, 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($e))
`;

const PS_UNPROTECT = `
Add-Type -AssemblyName System.Security
$in = [Console]::In.ReadToEnd().Trim()
$b = [Convert]::FromBase64String($in)
$d = [Security.Cryptography.ProtectedData]::Unprotect($b, $null, 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($d))
`;

function runPowerShell(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true },
    );
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(`DPAPI 调用失败: ${err.trim() || code}`));
    });
    child.stdin.end(input);
  });
}

export async function protect(plain: string): Promise<string> {
  if (!IS_WIN) return 'b64:' + Buffer.from(plain, 'utf8').toString('base64');
  return 'dpapi:' + (await runPowerShell(PS_PROTECT, plain));
}

export async function unprotect(stored: string): Promise<string> {
  if (stored.startsWith('b64:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
  if (stored.startsWith('dpapi:')) {
    const b64 = await runPowerShell(PS_UNPROTECT, stored.slice(6));
    return Buffer.from(b64, 'base64').toString('utf8');
  }
  throw new Error('无法识别的密钥格式');
}

export function mask(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}
