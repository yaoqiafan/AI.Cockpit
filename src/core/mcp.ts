import path from 'node:path';
import { applyEdits, modify, parse as parseJsonc } from 'jsonc-parser';
import type { McpEntry, McpServer, McpToolId } from '../shared/types.js';
import { backupFile } from './backup.js';
import { run } from './exec.js';
import { exists, readText, writeFileAtomic } from './fsutil.js';
import { exe } from './overrides.js';
import { HOME } from './paths.js';
import { httpError } from './services.js';

// =========================================================
//  MCP 服务：跨工具（Claude Code / opencode）统一查看与同步。
//   Claude Code（用户级）：~/.claude.json 的 mcpServers
//     { type: 'stdio', command, args, env } | { type: 'http' | 'sse', url, headers }
//     读取直接读文件；写入用官方命令 `claude mcp add-json/remove --scope user`，
//     不直接改 ~/.claude.json（Claude 运行时会频繁写它，直接改容易丢写入）。
//   opencode：opencode.jsonc 的 mcp
//     旧写法 mcp.<名称>，新写法 mcp.servers.<名称>（两者都认，写入用新写法）
//     { type: 'local', command: [cmd, ...args], environment, disabled? } | { type: 'remote', url, headers }
// =========================================================

const CLAUDE_JSON = path.join(HOME, '.claude.json');
const OPENCODE_CONFIG = path.join(HOME, '.config', 'opencode', 'opencode.jsonc');
const NAME_RE = /^[\w.-]{1,64}$/;

type Raw = Record<string, unknown>;

function fromClaude(name: string, v: Raw): McpServer {
  const type = String(v.type ?? (v.url ? 'http' : 'stdio'));
  if (type === 'http' || type === 'sse') {
    return { name, transport: type, url: String(v.url ?? ''), headers: (v.headers as Record<string, string>) ?? undefined };
  }
  return {
    name,
    transport: 'stdio',
    command: String(v.command ?? ''),
    args: Array.isArray(v.args) ? v.args.map(String) : [],
    env: (v.env as Record<string, string>) ?? undefined,
  };
}

function toClaude(s: McpServer): Raw {
  if (s.transport === 'stdio') return { type: 'stdio', command: s.command, args: s.args ?? [], ...(s.env && Object.keys(s.env).length ? { env: s.env } : {}) };
  return { type: s.transport, url: s.url, ...(s.headers && Object.keys(s.headers).length ? { headers: s.headers } : {}) };
}

function fromOpencode(name: string, v: Raw): McpServer {
  const disabled = v.disabled === true || v.enabled === false;
  if (v.type === 'remote') {
    return { name, transport: 'http', url: String(v.url ?? ''), headers: (v.headers as Record<string, string>) ?? undefined, disabled };
  }
  const cmd = Array.isArray(v.command) ? v.command.map(String) : [];
  return { name, transport: 'stdio', command: cmd[0] ?? '', args: cmd.slice(1), env: (v.environment as Record<string, string>) ?? undefined, disabled };
}

function toOpencode(s: McpServer): Raw {
  if (s.transport === 'stdio') {
    return { type: 'local', command: [s.command, ...(s.args ?? [])], ...(s.env && Object.keys(s.env).length ? { environment: s.env } : {}) };
  }
  return { type: 'remote', url: s.url, ...(s.headers && Object.keys(s.headers).length ? { headers: s.headers } : {}) };
}

async function readClaude(): Promise<Record<string, McpServer>> {
  if (!(await exists(CLAUDE_JSON))) return {};
  const j = JSON.parse(await readText(CLAUDE_JSON)) as { mcpServers?: Record<string, Raw> };
  return Object.fromEntries(Object.entries(j.mcpServers ?? {}).map(([k, v]) => [k, fromClaude(k, v)]));
}

/** 读取 opencode 的 MCP；返回每个名称所在的 JSON 路径，便于原位删除 */
async function readOpencode(): Promise<{ text: string; servers: Record<string, { server: McpServer; jsonPath: string[] }> }> {
  const text = (await exists(OPENCODE_CONFIG)) ? await readText(OPENCODE_CONFIG) : '';
  const j = (text ? parseJsonc(text) : {}) as { mcp?: Raw };
  const out: Record<string, { server: McpServer; jsonPath: string[] }> = {};
  const mcp = (j.mcp ?? {}) as Raw;
  for (const [k, v] of Object.entries(mcp)) {
    if (k === 'servers' || k === 'timeout' || !v || typeof v !== 'object') continue;
    out[k] = { server: fromOpencode(k, v as Raw), jsonPath: ['mcp', k] };
  }
  for (const [k, v] of Object.entries((mcp.servers ?? {}) as Raw)) {
    if (v && typeof v === 'object') out[k] = { server: fromOpencode(k, v as Raw), jsonPath: ['mcp', 'servers', k] };
  }
  return { text, servers: out };
}

/** 隐去 env / headers 的值（可能含密钥），只保留键名 */
function masked(s: McpServer): McpServer {
  const m = (o?: Record<string, string>) => (o ? Object.fromEntries(Object.keys(o).map((k) => [k, '••••'])) : undefined);
  return { ...s, env: m(s.env), headers: m(s.headers) };
}

/** 两份定义是否等价（忽略 disabled） */
function same(a: McpServer, b: McpServer): boolean {
  const norm = (s: McpServer) => JSON.stringify([s.transport === 'stdio' ? 'stdio' : 'remote', s.command, s.args ?? [], s.url, s.env ?? {}, s.headers ?? {}]);
  return norm(a) === norm(b);
}

export async function listMcp(): Promise<McpEntry[]> {
  const [claude, oc] = await Promise.all([readClaude(), readOpencode()]);
  const names = Array.from(new Set([...Object.keys(claude), ...Object.keys(oc.servers)])).sort();
  return names.map((name) => {
    const c = claude[name];
    const o = oc.servers[name]?.server;
    return {
      name,
      tools: {
        ...(c ? { 'claude-code': masked(c) } : {}),
        ...(o ? { opencode: masked(o) } : {}),
      },
      differs: !!(c && o && !same(c, o)),
    };
  });
}

async function writeClaude(s: McpServer): Promise<void> {
  // add-json 不覆盖同名，先删再加
  await run(exe('claude-code', 'claude'), ['mcp', 'remove', s.name, '--scope', 'user'], { timeoutMs: 30_000, cwd: HOME });
  const r = await run(exe('claude-code', 'claude'), ['mcp', 'add-json', s.name, JSON.stringify(toClaude(s)), '--scope', 'user'], { timeoutMs: 30_000, cwd: HOME });
  if (r.code !== 0) throw httpError(500, `claude mcp add-json 失败：${(r.stderr || r.stdout).trim().slice(0, 300)}`);
}

async function removeClaude(name: string): Promise<void> {
  const r = await run(exe('claude-code', 'claude'), ['mcp', 'remove', name, '--scope', 'user'], { timeoutMs: 30_000, cwd: HOME });
  if (r.code !== 0) throw httpError(500, `claude mcp remove 失败：${(r.stderr || r.stdout).trim().slice(0, 300)}`);
}

async function writeOpencode(s: McpServer): Promise<void> {
  const { text, servers } = await readOpencode();
  let t = text || '{\n  "$schema": "https://opencode.ai/config.json"\n}\n';
  await backupFile('opencode', 'config', OPENCODE_CONFIG, 'mcp');
  const fmt = { formattingOptions: { insertSpaces: true, tabSize: 2 } };
  // 同名旧写法先删掉，统一写到 mcp.servers
  const old = servers[s.name];
  if (old && old.jsonPath.length === 2) t = applyEdits(t, modify(t, old.jsonPath, undefined, fmt));
  t = applyEdits(t, modify(t, ['mcp', 'servers', s.name], toOpencode(s), fmt));
  await writeFileAtomic(OPENCODE_CONFIG, t);
}

async function removeOpencode(name: string): Promise<void> {
  const { text, servers } = await readOpencode();
  const hit = servers[name];
  if (!hit) return;
  await backupFile('opencode', 'config', OPENCODE_CONFIG, 'mcp-remove');
  await writeFileAtomic(OPENCODE_CONFIG, applyEdits(text, modify(text, hit.jsonPath, undefined, { formattingOptions: { insertSpaces: true, tabSize: 2 } })));
}

function validate(s: McpServer): McpServer {
  if (!NAME_RE.test(s.name)) throw httpError(400, '名称只能包含字母、数字、. _ -（最长 64）');
  if (s.transport === 'stdio') {
    if (!s.command?.trim()) throw httpError(400, '本地（stdio）服务需要填写命令');
  } else if (!/^https?:\/\/\S+$/.test(s.url ?? '')) {
    throw httpError(400, '远程服务需要 http(s) 地址');
  }
  return s;
}

/** 新增 / 覆盖到指定工具 */
export async function addMcp(s: McpServer, tools: McpToolId[]): Promise<void> {
  validate(s);
  if (!tools.length) throw httpError(400, '请至少选择一个工具');
  for (const t of tools) {
    if (t === 'claude-code') await writeClaude(s);
    else if (t === 'opencode') await writeOpencode(s);
  }
}

/** 把某个工具里的定义（含真实的 env / headers 值）同步到其他工具 */
export async function syncMcp(name: string, from: McpToolId, to: McpToolId[]): Promise<void> {
  const src = from === 'claude-code' ? (await readClaude())[name] : (await readOpencode()).servers[name]?.server;
  if (!src) throw httpError(404, `${from} 中没有 ${name}`);
  await addMcp({ ...src, disabled: undefined }, to.filter((t) => t !== from));
}

export async function removeMcp(name: string, tool: McpToolId): Promise<void> {
  if (tool === 'claude-code') await removeClaude(name);
  else if (tool === 'opencode') await removeOpencode(name);
  else throw httpError(400, '未知工具');
}
