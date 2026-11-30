import fs from 'node:fs/promises';
import { which } from './exec.js';

// =========================================================
//  工具可执行文件路径覆盖：工具不在 PATH 里（免安装版、自定义
//  安装目录）时，由用户在界面上指定 exe 路径。适配器一律通过
//  exe() 取命令名，通过 locate() 做安装检测。
// =========================================================

let overrides: Record<string, { exePath?: string }> = {};
/** PATH 里找不到、但在已知安装位置找到的可执行文件（服务进程的 PATH 不会随安装刷新） */
const autoFound = new Map<string, string>();

export function setOverrides(m: Record<string, { exePath?: string }> | undefined): void {
  overrides = m ?? {};
}

export function exeOverride(toolId: string): string | undefined {
  return overrides[toolId]?.exePath || undefined;
}

/** 该工具实际使用的命令：有覆盖路径用覆盖路径，否则用默认命令名（走 PATH） */
export function exe(toolId: string, defaultName: string): string {
  return exeOverride(toolId) ?? autoFound.get(toolId) ?? defaultName;
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}

/**
 * 安装检测：有覆盖路径时检查文件是否存在；否则在 PATH 中查找，
 * 找不到再依次检查 fallbacks（工具的默认安装位置）。
 */
export async function locate(toolId: string, defaultName: string, fallbacks: string[] = []): Promise<string | null> {
  const o = exeOverride(toolId);
  if (o) return (await isFile(o)) ? o : null;
  const found = await which(defaultName, true);
  if (found) {
    autoFound.delete(toolId);
    return found;
  }
  for (const f of fallbacks) {
    if (await isFile(f)) {
      autoFound.set(toolId, f);
      return f;
    }
  }
  autoFound.delete(toolId);
  return null;
}
