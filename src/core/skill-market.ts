/**
 * 联网安装 Skill。
 *
 * 来源：
 *  - GitHub 仓库：`owner/repo`、仓库地址，或 `…/tree/<分支>/<子目录>` 地址。
 *    用 git trees 接口一次列出仓库中所有 SKILL.md（1 次 API 调用），
 *    文件内容从 raw.githubusercontent.com 下载（不占 API 次数），只下载选中的 Skill。
 *  - 压缩包直链（.zip / .tar.gz / .tgz）：下载后用系统 tar.exe 解压到临时目录，再扫描其中的 Skill。
 *  - 搜索：GitHub 仓库搜索（默认列出 agent-skills 主题下的热门仓库）。
 *
 * 网络请求按「自动」规则走默认代理。未登录的 GitHub API 每小时 60 次；
 * 设置环境变量 GITHUB_TOKEN 可提高到 5000 次。
 *
 * 下载的内容只会被复制，绝不执行；复制时跳过符号链接。
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ProxyAgent, fetch as ufetch, type Dispatcher } from 'undici';
import { run } from './exec.js';
import { ensureDir, exists } from './fsutil.js';
import { RUNTIME_DIR } from './paths.js';
import { proxyUrl, resolveProxy } from './proxy.js';
import { httpError } from './services.js';
import { placeSkillDir } from './skills.js';
import { loadConfig } from './store.js';

const DL_DIR = path.join(RUNTIME_DIR, 'skill-dl');
const MAX_SKILL_BYTES = 50 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;

// ================= 网络 =================

let agentCache: { url: string; agent: ProxyAgent } | null = null;
async function dispatcher(): Promise<Dispatcher | undefined> {
  const p = resolveProxy(await loadConfig(), 'auto', undefined, true);
  if (!p) return undefined;
  const url = proxyUrl(p);
  if (agentCache?.url !== url) agentCache = { url, agent: new ProxyAgent(url) };
  return agentCache.agent;
}

async function request(url: string, opts: { accept?: string; timeoutMs?: number } = {}) {
  const headers: Record<string, string> = { 'user-agent': 'aicockpit-go', accept: opts.accept ?? 'application/vnd.github+json' };
  if (url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  try {
    return await ufetch(url, { headers, dispatcher: await dispatcher(), signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000) });
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw httpError(502, `网络请求失败：${cause?.code ?? cause?.message ?? (e as Error).message}（${new URL(url).host}）。请检查代理设置`);
  }
}

async function ghJson<T>(apiPath: string): Promise<T> {
  const res = await request(`https://api.github.com${apiPath}`);
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      const min = reset ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60000)) : 60;
      throw httpError(429, `GitHub API 访问次数已用完，约 ${min} 分钟后恢复（可设置环境变量 GITHUB_TOKEN 提高上限）`);
    }
  }
  if (res.status === 404) throw httpError(404, '找不到该仓库或路径（私有仓库暂不支持）');
  if (!res.ok) throw httpError(502, `GitHub 返回 HTTP ${res.status}`);
  return (await res.json()) as T;
}

// ================= SKILL.md 解析 =================

function frontmatter(text: string): { name?: string; description?: string } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^(name|description):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^[>|][-+]?$/.test(v)) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      v = block.join(' ');
    }
    out[kv[1]] = v.replace(/^(['"])([\s\S]*)\1$/, '$2');
  }
  return out;
}

// ================= 类型 =================

export type MarketSource = { type: 'github'; owner: string; repo: string; ref: string } | { type: 'archive'; id: string; url: string };

export interface MarketSkill {
  /** 来源内的相对目录（仓库根目录的 Skill 为空字符串） */
  path: string;
  /** 安装后的目录名 */
  dirName: string;
  name: string;
  description: string;
  files: number;
  size: number;
}

export interface MarketRepo {
  fullName: string;
  description: string;
  stars: number;
  updatedAt: string;
  url: string;
}

// ================= 搜索 =================

export async function searchRepos(keyword: string): Promise<MarketRepo[]> {
  const kw = keyword.trim();
  const q = kw ? `${kw} skill` : 'topic:agent-skills';
  const r = await ghJson<{ items: Array<Record<string, unknown>> }>(`/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`);
  return r.items.map((x) => ({
    fullName: String(x.full_name),
    description: String(x.description ?? ''),
    stars: Number(x.stargazers_count ?? 0),
    updatedAt: String(x.pushed_at ?? x.updated_at ?? ''),
    url: String(x.html_url),
  }));
}

// ================= GitHub 仓库 =================

interface TreeEntry {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  size?: number;
}

const treeCache = new Map<string, { at: number; entries: TreeEntry[] }>();

async function repoTree(owner: string, repo: string, ref: string): Promise<TreeEntry[]> {
  const k = `${owner}/${repo}@${ref}`.toLowerCase();
  const hit = treeCache.get(k);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.entries;
  const t = await ghJson<{ tree: TreeEntry[]; truncated: boolean }>(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  if (t.truncated) throw httpError(400, '仓库文件过多，GitHub 只返回了部分目录；请改用指向具体 Skill 子目录的地址');
  treeCache.set(k, { at: Date.now(), entries: t.tree });
  return t.tree;
}

const rawUrl = (s: { owner: string; repo: string; ref: string }, p: string) =>
  `https://raw.githubusercontent.com/${s.owner}/${s.repo}/${encodeURIComponent(s.ref)}/${p.split('/').map(encodeURIComponent).join('/')}`;

/** 解析用户输入：owner/repo、GitHub 地址（可含 tree/<ref>/<子目录>）或压缩包直链 */
function parseInput(input: string): { kind: 'github'; owner: string; repo: string; ref?: string; sub: string } | { kind: 'archive'; url: string } {
  const s = input.trim().replace(/\/+$/, '');
  const short = /^([\w.-]+)\/([\w.-]+)$/.exec(s);
  if (short) return { kind: 'github', owner: short[1], repo: short[2].replace(/\.git$/, ''), sub: '' };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw httpError(400, '请输入 owner/repo、GitHub 仓库地址或压缩包下载地址');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw httpError(400, '仅支持 http / https 地址');
  // 压缩包直链优先（包括 github.com/…/archive/….zip）
  if (/\.(zip|tar\.gz|tgz)$/i.test(u.pathname)) return { kind: 'archive', url: u.toString() };
  if (u.hostname === 'github.com') {
    const seg = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (seg.length < 2) throw httpError(400, 'GitHub 地址需要包含仓库名');
    const [owner, repo, kind, ref, ...rest] = seg;
    if ((kind === 'tree' || kind === 'blob') && ref) {
      let sub = rest.join('/');
      if (kind === 'blob') sub = /(^|\/)SKILL\.md$/i.test(sub) ? path.posix.dirname(sub).replace(/^\.$/, '') : path.posix.dirname(sub);
      return { kind: 'github', owner, repo: repo.replace(/\.git$/, ''), ref, sub };
    }
    return { kind: 'github', owner, repo: repo.replace(/\.git$/, ''), sub: '' };
  }
  if (/\.(zip|tar\.gz|tgz)$/i.test(u.pathname)) return { kind: 'archive', url: u.toString() };
  throw httpError(400, '无法识别的地址：支持 GitHub 仓库地址，或以 .zip / .tar.gz / .tgz 结尾的压缩包');
}

const dirNameOf = (p: string, fallback: string) => (p ? path.posix.basename(p) : fallback).replace(/[^\w.\-\u4e00-\u9fa5]/g, '-');

async function browseGithub(owner: string, repo: string, ref: string | undefined, sub: string) {
  if (!ref) ref = (await ghJson<{ default_branch: string }>(`/repos/${owner}/${repo}`)).default_branch;
  const source = { type: 'github' as const, owner, repo, ref };
  const tree = await repoTree(owner, repo, ref);
  const prefix = sub ? sub.replace(/\/+$/, '') + '/' : '';
  const dirs = tree
    .filter((e) => e.type === 'blob' && /(^|\/)SKILL\.md$/.test(e.path))
    .map((e) => path.posix.dirname(e.path).replace(/^\.$/, ''))
    .filter((d) => !prefix || d === sub || (d + '/').startsWith(prefix));
  if (!dirs.length) throw httpError(404, sub ? `${sub} 下没有找到 SKILL.md` : '该仓库中没有找到 SKILL.md');
  if (dirs.length > 200) throw httpError(400, `找到 ${dirs.length} 个 Skill，数量过多；请改用指向子目录的地址`);

  const skills: MarketSkill[] = await mapLimit(dirs, 8, async (d) => {
    const files = tree.filter((e) => e.type === 'blob' && (!d || e.path.startsWith(d + '/')));
    const size = files.reduce((n, f) => n + (f.size ?? 0), 0);
    let meta: { name?: string; description?: string } = {};
    try {
      const res = await request(rawUrl(source, d ? `${d}/SKILL.md` : 'SKILL.md'), { accept: '*/*' });
      if (res.ok) meta = frontmatter((await res.text()).slice(0, 16_000));
    } catch {
      /* 元数据缺失不影响列出 */
    }
    return {
      path: d,
      dirName: dirNameOf(d, repo),
      name: meta.name || dirNameOf(d, repo),
      description: (meta.description ?? '').replace(/\s+/g, ' ').slice(0, 400),
      files: d ? files.length : files.length,
      size,
    };
  });
  return { source, skills: skills.sort((a, b) => a.name.localeCompare(b.name)) };
}

// ================= 压缩包 =================

const archiveSessions = new Map<string, { dir: string; url: string; at: number }>();

async function cleanupArchives() {
  for (const [id, s] of archiveSessions) {
    if (Date.now() - s.at > 30 * 60_000) {
      archiveSessions.delete(id);
      await fs.rm(path.dirname(s.dir), { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function download(url: string, file: string, limit: number): Promise<void> {
  const res = await request(url, { accept: '*/*', timeoutMs: 120_000 });
  if (!res.ok || !res.body) throw httpError(502, `下载失败：HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > limit) throw httpError(400, `文件过大（${(len / 1048576).toFixed(1)} MB），上限 ${limit / 1048576} MB`);
  const fh = await fs.open(file, 'w');
  let total = 0;
  try {
    for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
      total += chunk.length;
      if (total > limit) throw httpError(400, `文件超过 ${limit / 1048576} MB 上限`);
      await fh.write(chunk);
    }
  } finally {
    await fh.close();
  }
}

async function scanForSkills(root: string, rel = '', depth = 0, out: string[] = []): Promise<string[]> {
  const dir = path.join(root, rel);
  if (await exists(path.join(dir, 'SKILL.md'))) {
    out.push(rel.replace(/\\/g, '/'));
    return out;
  }
  if (depth >= 6) return out;
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.') && e.name !== 'node_modules') {
      await scanForSkills(root, path.join(rel, e.name), depth + 1, out);
    }
  }
  return out;
}

async function dirStats(dir: string): Promise<{ files: number; size: number }> {
  let files = 0;
  let size = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    files++;
    size += (await fs.stat(path.join(e.parentPath, e.name))).size;
  }
  return { files, size };
}

async function browseArchive(url: string) {
  await cleanupArchives();
  const id = crypto.randomBytes(8).toString('hex');
  const base = path.join(DL_DIR, id);
  const extract = path.join(base, 'x');
  await ensureDir(extract);
  const name = path.basename(new URL(url).pathname) || 'archive';
  const file = path.join(base, name);
  await download(url, file, MAX_ARCHIVE_BYTES);
  // 系统自带的 bsdtar：支持 zip 与 tar.gz，默认拒绝绝对路径和 .. 路径
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const r = await run(tar, ['-xf', file, '-C', extract], { timeoutMs: 120_000 });
  if (r.code !== 0) throw httpError(400, `解压失败：${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  archiveSessions.set(id, { dir: extract, url, at: Date.now() });
  const dirs = await scanForSkills(extract);
  if (!dirs.length) throw httpError(404, '压缩包中没有找到 SKILL.md');
  const fallback = name.replace(/\.(zip|tar\.gz|tgz)$/i, '');
  const skills: MarketSkill[] = [];
  for (const d of dirs) {
    const abs = path.join(extract, d);
    const meta = frontmatter((await fs.readFile(path.join(abs, 'SKILL.md'), 'utf8')).slice(0, 16_000));
    skills.push({
      path: d,
      dirName: dirNameOf(d, fallback),
      name: meta.name || dirNameOf(d, fallback),
      description: (meta.description ?? '').replace(/\s+/g, ' ').slice(0, 400),
      ...(await dirStats(abs)),
    });
  }
  return { source: { type: 'archive' as const, id, url }, skills };
}

// ================= 对外接口 =================

export async function browse(input: string): Promise<{ source: MarketSource; skills: MarketSkill[] }> {
  const p = parseInput(input);
  return p.kind === 'github' ? browseGithub(p.owner, p.repo, p.ref, p.sub) : browseArchive(p.url);
}

function archiveDir(source: Extract<MarketSource, { type: 'archive' }>): string {
  const s = archiveSessions.get(source.id);
  if (!s) throw httpError(410, '压缩包缓存已过期，请重新解析地址');
  s.at = Date.now();
  return s.dir;
}

/** 安全拼接来源内的相对路径 */
function within(base: string, rel: string): string {
  const abs = path.resolve(base, rel);
  if (abs !== path.resolve(base) && !abs.startsWith(path.resolve(base) + path.sep)) throw httpError(400, '非法路径');
  return abs;
}

export async function readRemoteDoc(source: MarketSource, skillPath: string): Promise<string> {
  if (source.type === 'archive') return fs.readFile(path.join(within(archiveDir(source), skillPath), 'SKILL.md'), 'utf8');
  const res = await request(rawUrl(source, skillPath ? `${skillPath}/SKILL.md` : 'SKILL.md'), { accept: '*/*' });
  if (!res.ok) throw httpError(502, `读取 SKILL.md 失败：HTTP ${res.status}`);
  return res.text();
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

/** 下载 GitHub 仓库中某个 Skill 目录到临时目录 */
async function fetchGithubSkill(source: Extract<MarketSource, { type: 'github' }>, skillPath: string, dest: string): Promise<void> {
  const tree = await repoTree(source.owner, source.repo, source.ref);
  const files = tree.filter((e) => e.type === 'blob' && (!skillPath || e.path.startsWith(skillPath + '/')));
  if (!files.some((f) => f.path === (skillPath ? `${skillPath}/SKILL.md` : 'SKILL.md'))) throw httpError(404, `${skillPath || '仓库根目录'} 中没有 SKILL.md`);
  const total = files.reduce((n, f) => n + (f.size ?? 0), 0);
  if (total > MAX_SKILL_BYTES) throw httpError(400, `该 Skill 共 ${(total / 1048576).toFixed(1)} MB，超过 ${MAX_SKILL_BYTES / 1048576} MB 上限`);
  await mapLimit(files, 6, async (f) => {
    const rel = skillPath ? f.path.slice(skillPath.length + 1) : f.path;
    // 根目录 Skill 时跳过仓库自身的元数据目录
    if (!skillPath && /^\.(git|github)\//.test(rel)) return;
    const target = within(dest, rel);
    await ensureDir(path.dirname(target));
    const res = await request(rawUrl(source, f.path), { accept: '*/*', timeoutMs: 60_000 });
    if (!res.ok) throw httpError(502, `下载 ${f.path} 失败：HTTP ${res.status}`);
    await fs.writeFile(target, Buffer.from(await res.arrayBuffer()));
  });
}

export async function installSkills(opts: {
  source: MarketSource;
  paths: string[];
  rootId: string;
  overwrite: boolean;
}): Promise<Array<{ path: string; backup?: string }>> {
  if (!opts.paths.length) throw httpError(400, '请选择要安装的 Skill');
  const results: Array<{ path: string; backup?: string }> = [];
  for (const p of opts.paths) {
    const tmp = path.join(DL_DIR, `inst-${crypto.randomBytes(6).toString('hex')}`);
    try {
      let srcDir: string;
      let dirName: string;
      let origin: Record<string, unknown>;
      if (opts.source.type === 'github') {
        srcDir = path.join(tmp, 'skill');
        await fetchGithubSkill(opts.source, p, srcDir);
        dirName = dirNameOf(p, opts.source.repo);
        origin = { type: 'github', repo: `${opts.source.owner}/${opts.source.repo}`, ref: opts.source.ref, path: p };
      } else {
        const base = archiveDir(opts.source);
        srcDir = within(base, p);
        if (!(await exists(path.join(srcDir, 'SKILL.md')))) throw httpError(404, `${p} 中没有 SKILL.md`);
        dirName = dirNameOf(p, path.basename(new URL(opts.source.url).pathname).replace(/\.(zip|tar\.gz|tgz)$/i, ''));
        origin = { type: 'archive', url: opts.source.url, path: p };
      }
      const r = await placeSkillDir(srcDir, opts.rootId, dirName, opts.overwrite);
      // 记录来源，便于以后核对或更新
      await fs.writeFile(path.join(r.path, '.aicockpit-source.json'), JSON.stringify({ ...origin, installedAt: new Date().toISOString() }, null, 2));
      results.push(r);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }
  return results;
}
