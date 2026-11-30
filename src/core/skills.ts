/**
 * 技能（Agent Skills）管理。
 *
 * Skill 是一个包含 SKILL.md 的目录，各工具从各自的用户级目录读取：
 *   ~/.claude/skills（Claude Code、opencode 兼容）、~/.agents/skills（Z Code）、
 *   ~/.gemini/config/skills（Antigravity）、~/.config/opencode/skills（opencode）……
 * 目录由各适配器的 skillDirs() 声明。
 *
 * 「共享」= 在目标目录创建指向原目录的目录联接（junction，Windows 无需管理员权限），
 * 原 Skill 升级后所有工具自动同步；「取消共享」只删除联接，不动原目录；
 * 「移除」把原目录移到备份目录，并清理指向它的联接。
 */
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SkillLocation, SkillRootView, SkillView } from '../shared/types.js';
import { allAdapters } from '../adapters/registry.js';
import { ensureDir, exists } from './fsutil.js';
import { BACKUP_DIR, HOME, IS_WIN } from './paths.js';
import { httpError } from './services.js';
import { skillCliFor } from './skill-cli.js';

const norm = (p: string) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
const tilde = (p: string) => (norm(p).startsWith(norm(HOME) + path.sep) ? '~' + p.slice(HOME.length).replace(/\\/g, '/') : p);

// ================= 目录 =================

export function skillRoots(): Array<Omit<SkillRootView, 'exists'>> {
  const map = new Map<string, Omit<SkillRootView, 'exists'>>();
  for (const { adapter } of allAdapters()) {
    for (const d of adapter.skillDirs?.() ?? []) {
      const key = norm(d.path);
      let r = map.get(key);
      if (!r) {
        r = { id: tilde(d.path), label: tilde(d.path), path: path.resolve(d.path), tools: [] };
        map.set(key, r);
      }
      r.tools.push({ id: adapter.id, name: adapter.name, source: d.source });
    }
  }
  return [...map.values()];
}

function findRoot(rootId: string) {
  const r = skillRoots().find((x) => x.id === rootId);
  if (!r) throw httpError(400, `未知的 Skill 目录：${rootId}`);
  return r;
}

/** 只允许操作已知 Skill 目录下的直接子目录 */
function rootOfPath(p: string) {
  const parent = norm(path.dirname(p));
  const r = skillRoots().find((x) => norm(x.path) === parent);
  if (!r) throw httpError(400, '路径不在任何 Skill 目录下');
  return r;
}

// ================= 扫描 =================

interface Meta {
  name?: string;
  description?: string;
}

/** 解析 SKILL.md 开头的 YAML frontmatter（只取 name / description，支持单行与折叠块） */
function parseFrontmatter(text: string): Meta {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out: Meta = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^(name|description):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^[>|][-+]?$/.test(v)) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      v = block.join(' ');
    }
    v = v.replace(/^(['"])([\s\S]*)\1$/, '$2');
    out[kv[1] as keyof Meta] = v;
  }
  return out;
}

async function readMeta(dir: string): Promise<Meta> {
  try {
    const fh = await fs.open(path.join(dir, 'SKILL.md'));
    try {
      const buf = Buffer.alloc(8192);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      return parseFrontmatter(buf.subarray(0, bytesRead).toString('utf8'));
    } finally {
      await fh.close();
    }
  } catch {
    return {};
  }
}

interface Found {
  loc: SkillLocation;
  real: string | null;
  dirName: string;
}

async function scanRoot(root: { id: string; path: string }): Promise<Found[]> {
  const out: Found[] = [];
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(root.path, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(root.path, e.name);
    let st;
    try {
      st = await fs.lstat(p);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      // Windows 上目录联接也报告为符号链接
      let target = '';
      try {
        target = await fs.readlink(p);
      } catch {
        /* ignore */
      }
      let real: string | null = null;
      try {
        real = await fs.realpath(p);
      } catch {
        /* 链接失效 */
      }
      if (real && !(await exists(path.join(real, 'SKILL.md')))) continue;
      out.push({ loc: { rootId: root.id, path: p, link: true, linkTarget: target || undefined, broken: !real }, real, dirName: e.name });
      continue;
    }
    if (!st.isDirectory()) continue;
    if (await exists(path.join(p, 'SKILL.md'))) {
      out.push({ loc: { rootId: root.id, path: p, link: false }, real: await fs.realpath(p), dirName: e.name });
      continue;
    }
    // 不是 Skill 的子目录：再看两层（如 ~/.claude/skills/synced/<id>/<skill>），视为其他程序管理
    const nested = async (dir: string, depth: number) => {
      let sub: import('node:fs').Dirent[];
      try {
        sub = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const s of sub) {
        if (!s.isDirectory() || s.name.startsWith('.')) continue;
        const sp = path.join(dir, s.name);
        if (await exists(path.join(sp, 'SKILL.md'))) {
          out.push({ loc: { rootId: root.id, path: sp, link: false, managed: e.name }, real: await fs.realpath(sp), dirName: s.name });
        } else if (depth < 2) await nested(sp, depth + 1);
      }
    };
    await nested(p, 1);
  }
  return out;
}

export async function listSkills(): Promise<{ roots: SkillRootView[]; skills: SkillView[] }> {
  const roots = skillRoots();
  const views: SkillRootView[] = await Promise.all(roots.map(async (r) => ({ ...r, exists: await exists(r.path) })));
  const found = (await Promise.all(roots.map(scanRoot))).flat();

  const groups = new Map<string, Found[]>();
  for (const f of found) {
    const k = f.real ? norm(f.real) : norm(f.loc.path);
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }

  const skills: SkillView[] = [];
  for (const [k, fs_] of groups) {
    const real = fs_.find((f) => f.real)?.real ?? null;
    const meta = real ? await readMeta(real) : {};
    let origin: SkillView['origin'];
    if (real) {
      try {
        origin = JSON.parse(await fs.readFile(path.join(real, '.aicockpit-source.json'), 'utf8'));
      } catch {
        /* 非联网安装 */
      }
    }
    const name = meta.name || fs_[0].dirName;
    const visible = new Set<string>();
    for (const f of fs_) {
      if (f.loc.broken) continue;
      for (const t of roots.find((r) => r.id === f.loc.rootId)?.tools ?? []) visible.add(t.id);
    }
    skills.push({
      key: crypto.createHash('sha1').update(k).digest('hex').slice(0, 12),
      name,
      description: (meta.description ?? '').replace(/\s+/g, ' ').slice(0, 400),
      realPath: real,
      locations: fs_.map((f) => f.loc),
      visibleTo: [...visible],
      cliId: skillCliFor(name)?.id,
      origin,
    });
  }
  skills.sort((a, b) => Number(!!a.locations[0].managed) - Number(!!b.locations[0].managed) || a.name.localeCompare(b.name));
  return { roots: views, skills };
}

async function findSkill(key: string): Promise<SkillView> {
  const s = (await listSkills()).skills.find((x) => x.key === key);
  if (!s) throw httpError(404, 'Skill 不存在或已被移动，请刷新');
  return s;
}

// ================= 操作 =================

/** 把 Skill 共享到另一个目录：创建指向原目录的目录联接 */
export async function shareSkill(key: string, rootId: string): Promise<string> {
  const s = await findSkill(key);
  if (!s.realPath) throw httpError(400, '该 Skill 的链接已失效，无法共享');
  const root = findRoot(rootId);
  if (s.locations.some((l) => l.rootId === rootId && !l.broken)) throw httpError(409, '该目录中已有这个 Skill');
  const dest = path.join(root.path, path.basename(s.realPath));
  try {
    await fs.lstat(dest);
    throw httpError(409, `目标位置已存在同名目录：${dest}`);
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode) throw e;
  }
  await ensureDir(root.path);
  await fs.symlink(s.realPath, dest, IS_WIN ? 'junction' : 'dir');
  return dest;
}

/** 取消共享：只删除联接本身 */
export async function unshareSkill(p: string): Promise<void> {
  rootOfPath(p);
  const st = await fs.lstat(p).catch(() => null);
  if (!st) throw httpError(404, '链接不存在');
  if (!st.isSymbolicLink()) throw httpError(400, '这不是共享产生的链接；如需删除原 Skill，请使用「移除」');
  await fs.unlink(p);
}

/** 移除原 Skill：移动到备份目录，并删除所有指向它的联接 */
export async function removeSkill(key: string): Promise<string> {
  const s = await findSkill(key);
  const origin = s.locations.find((l) => !l.link && !l.managed);
  if (!origin) throw httpError(400, s.locations.some((l) => l.managed) ? '该 Skill 由其他程序管理，不能在这里移除' : '只找到链接，请改用「取消共享」');
  rootOfPath(origin.path);
  for (const l of s.locations) if (l.link) await fs.unlink(l.path).catch(() => {});
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, 'skills', `${path.basename(origin.path)}-${stamp}`);
  await ensureDir(path.dirname(dest));
  try {
    await fs.rename(origin.path, dest);
  } catch {
    // 跨盘时无法 rename
    await fs.cp(origin.path, dest, { recursive: true });
    await fs.rm(origin.path, { recursive: true, force: true });
  }
  return dest;
}

/** 复制时跳过符号链接 / 联接：来自网络的压缩包可能借此引用本机其他文件 */
export async function copySkillTree(src: string, dest: string): Promise<void> {
  await fs.cp(src, dest, {
    recursive: true,
    filter: async (s) => !(await fs.lstat(s)).isSymbolicLink(),
  });
}

/**
 * 把已准备好的 Skill 目录放入指定 Skill 目录。
 * 同名目录已存在时：overwrite=true 则先把旧目录移入备份（更新），否则报冲突。
 */
export async function placeSkillDir(src: string, rootId: string, dirName: string, overwrite: boolean): Promise<{ path: string; backup?: string }> {
  if (!/^[\w.\-一-龥]+$/.test(dirName) || dirName.startsWith('.')) throw httpError(400, `不合法的 Skill 目录名：${dirName}`);
  const root = findRoot(rootId);
  const dest = path.join(root.path, dirName);
  let backup: string | undefined;
  const st = await fs.lstat(dest).catch(() => null);
  if (st) {
    if (st.isSymbolicLink()) throw httpError(409, `${dest} 是共享链接，请到它的原目录更新`);
    if (!overwrite) throw httpError(409, `目标位置已存在同名 Skill：${dest}`);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backup = path.join(BACKUP_DIR, 'skills', `${dirName}-${stamp}`);
    await ensureDir(path.dirname(backup));
    await fs.rename(dest, backup).catch(async () => {
      await fs.cp(dest, backup!, { recursive: true });
      await fs.rm(dest, { recursive: true, force: true });
    });
  }
  await ensureDir(root.path);
  await copySkillTree(src, dest);
  return { path: dest, backup };
}

/** 从本地文件夹导入 Skill（复制）到指定目录 */
export async function importSkill(src: string, rootId: string): Promise<string> {
  if (!(await exists(path.join(src, 'SKILL.md')))) throw httpError(400, '所选文件夹中没有 SKILL.md');
  const root = findRoot(rootId);
  const dest = path.join(root.path, path.basename(src));
  if (norm(src) === norm(dest)) throw httpError(400, '该 Skill 已在目标目录中');
  if (await fs.lstat(dest).catch(() => null)) throw httpError(409, `目标位置已存在同名目录：${dest}`);
  await ensureDir(root.path);
  await fs.cp(src, dest, { recursive: true, dereference: true });
  return dest;
}

export async function readSkillDoc(key: string): Promise<{ path: string; text: string }> {
  const s = await findSkill(key);
  if (!s.realPath) throw httpError(400, '链接已失效');
  const file = path.join(s.realPath, 'SKILL.md');
  const text = await fs.readFile(file, 'utf8');
  return { path: file, text: text.length > 200_000 ? text.slice(0, 200_000) + '\n\n…（内容过长，已截断）' : text };
}

/** 在资源管理器中打开 Skill 所在目录 */
export async function openSkillFolder(key: string): Promise<void> {
  const s = await findSkill(key);
  const p = s.realPath ?? path.dirname(s.locations[0].path);
  if (!IS_WIN) throw httpError(400, '仅支持 Windows');
  spawn('explorer.exe', [p], { detached: true, stdio: 'ignore' }).unref();
}
