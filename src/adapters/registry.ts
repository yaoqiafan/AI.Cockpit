import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exists } from '../core/fsutil.js';
import { PLUGIN_DIR } from '../core/paths.js';
import { antigravityCli } from './antigravity-cli.js';
import { claudeCode } from './claude-code.js';
import { antigravityApp, zcodeDesktop } from './desktop.js';
import { opencode } from './opencode.js';
import { zcodeCli } from './zcode.js';
import type { ToolAdapter } from './types.js';

const builtins: ToolAdapter[] = [claudeCode, opencode, antigravityCli, zcodeCli, zcodeDesktop, antigravityApp];

const adapters = new Map<string, { adapter: ToolAdapter; builtin: boolean }>();
const loadErrors: string[] = [];

function validate(a: unknown): a is ToolAdapter {
  const x = a as ToolAdapter;
  return !!x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.detect === 'function' && typeof x.buildLaunch === 'function';
}

/** 加载内置适配器 + 插件目录里的用户适配器（同 id 时插件覆盖内置） */
export async function loadAdapters(): Promise<void> {
  adapters.clear();
  loadErrors.length = 0;
  for (const a of builtins) adapters.set(a.id, { adapter: a, builtin: true });
  if (!(await exists(PLUGIN_DIR))) return;
  for (const f of await fs.readdir(PLUGIN_DIR)) {
    if (!/\.(mjs|js)$/.test(f)) continue;
    try {
      const mod = await import(pathToFileURL(path.join(PLUGIN_DIR, f)).href);
      const a = mod.default ?? mod.adapter;
      if (!validate(a)) throw new Error('默认导出不是合法的 ToolAdapter（需要 id / name / detect / buildLaunch）');
      a.protocols ??= [];
      a.kind ??= 'cli';
      a.description ??= '';
      adapters.set(a.id, { adapter: a, builtin: false });
    } catch (e) {
      loadErrors.push(`${f}: ${(e as Error).message}`);
    }
  }
}

export function getAdapter(id: string): ToolAdapter {
  const e = adapters.get(id);
  if (!e) throw Object.assign(new Error(`未知工具: ${id}`), { statusCode: 404 });
  return e.adapter;
}

export function allAdapters(): Array<{ adapter: ToolAdapter; builtin: boolean }> {
  return [...adapters.values()];
}

export function adapterLoadErrors(): string[] {
  return [...loadErrors];
}
