import fs from 'node:fs/promises';
import path from 'node:path';
import { BACKUP_DIR } from './paths.js';
import { ensureDir, exists } from './fsutil.js';

// 每个工具的每个配置文件单独一个备份目录：backups/<toolId>/<fileId>/<时间戳>.bak

const KEEP = 30;

function dirFor(toolId: string, fileId: string): string {
  return path.join(BACKUP_DIR, toolId, fileId);
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export interface BackupInfo {
  name: string;
  time: number;
  size: number;
}

/** 备份文件当前内容；文件不存在则跳过。返回备份名 */
export async function backupFile(toolId: string, fileId: string, file: string, reason = 'edit'): Promise<string | null> {
  if (!(await exists(file))) return null;
  const dir = dirFor(toolId, fileId);
  await ensureDir(dir);
  const name = `${stamp()}_${reason}.bak`;
  await fs.copyFile(file, path.join(dir, name));
  await prune(dir);
  return name;
}

async function prune(dir: string): Promise<void> {
  const list = (await fs.readdir(dir)).filter((f) => f.endsWith('.bak')).sort();
  for (const f of list.slice(0, Math.max(0, list.length - KEEP))) {
    await fs.unlink(path.join(dir, f)).catch(() => {});
  }
}

export async function listBackups(toolId: string, fileId: string): Promise<BackupInfo[]> {
  const dir = dirFor(toolId, fileId);
  if (!(await exists(dir))) return [];
  const names = (await fs.readdir(dir)).filter((f) => f.endsWith('.bak'));
  const out: BackupInfo[] = [];
  for (const name of names) {
    const st = await fs.stat(path.join(dir, name));
    out.push({ name, time: st.mtimeMs, size: st.size });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

function safeName(name: string): string {
  if (!/^[\w.-]+\.bak$/.test(name)) throw new Error('非法的备份名');
  return name;
}

export async function readBackup(toolId: string, fileId: string, name: string): Promise<string> {
  return fs.readFile(path.join(dirFor(toolId, fileId), safeName(name)), 'utf8');
}

/** 还原：先把当前文件备份一次（reason=before-restore），再覆盖 */
export async function restoreBackup(toolId: string, fileId: string, name: string, target: string): Promise<void> {
  const src = path.join(dirFor(toolId, fileId), safeName(name));
  await backupFile(toolId, fileId, target, 'before-restore');
  await ensureDir(path.dirname(target));
  await fs.copyFile(src, target);
}
