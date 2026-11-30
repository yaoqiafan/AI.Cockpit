/**
 * 带配套命令行工具的 Skill（如即梦）：检测 CLI、查询账号、安装 / 升级、登录。
 *
 * 新增预设：在 PRESETS 中加一项即可，界面会自动显示。
 * 安装与登录都在新的控制台窗口中执行，由用户在窗口和浏览器中完成。
 */
import path from 'node:path';
import type { SkillCliView } from '../shared/types.js';
import { run, which } from './exec.js';
import { exists } from './fsutil.js';
import { HOME } from './paths.js';
import { httpError } from './services.js';
import { openTerminal } from './terminal.js';

interface SkillCliPreset {
  id: string;
  name: string;
  description: string;
  homepage?: string;
  /** 关联的 Skill 名称（SKILL.md 的 name） */
  skillNames: string[];
  /** 可执行文件：先查 PATH，再查这些位置 */
  command: string;
  candidates: string[];
  /** 安装 / 升级（PowerShell 命令，在新窗口执行） */
  installPs: string;
  version(exe: string): Promise<string | undefined>;
  account(exe: string): Promise<SkillCliView['account']>;
  loginArgs: string[];
}

/** 解析 CLI 输出的 JSON（即梦 CLI 的 schemaVersion 2 格式） */
function parseJson(text: string): { ok?: boolean; data?: Record<string, unknown>; error?: { code?: number; message?: string } } | null {
  try {
    return JSON.parse(text.trim());
  } catch {
    return null;
  }
}

const PRESETS: SkillCliPreset[] = [
  {
    id: 'jimeng',
    name: '即梦 CLI',
    description: '即梦（dreamina-canvas）图片、视频、音频创作；配套 Skill 让编程助手直接调用即梦生成内容',
    homepage: 'https://jimeng.jianying.com',
    skillNames: ['dreamina-canvas-cli'],
    command: 'dreamina-canvas',
    candidates: [path.join(HOME, 'bin', 'dreamina-canvas.exe')],
    installPs: 'irm https://jimeng.jianying.com/canvas-cli/install.ps1 | iex',
    async version(exe) {
      const r = await run(exe, ['--format', 'json', 'version'], { timeoutMs: 20_000 });
      const j = parseJson(r.stdout);
      return j?.ok ? String(j.data?.version ?? '') || undefined : undefined;
    },
    async account(exe) {
      const r = await run(exe, ['auth', 'account', '--format', 'json'], { timeoutMs: 30_000 });
      const j = parseJson(r.stdout);
      if (!j) return { loggedIn: false, detail: (r.stderr || r.stdout).trim().slice(0, 200) || '查询失败' };
      if (!j.ok) return { loggedIn: false, detail: r.code === 11 ? '未登录' : (j.error?.message ?? '查询失败') };
      const d = j.data ?? {};
      const parts: string[] = [];
      if (d.isVip) {
        const exp = typeof d.vipLevelExpiresAt === 'string' ? d.vipLevelExpiresAt.slice(0, 10) : '';
        parts.push(`会员${d.vipLevel ? `（${d.vipLevel}）` : ''}${exp ? `，${exp} 到期` : ''}`);
      } else parts.push('非会员');
      if (d.availableCredits != null) parts.push(`积分 ${d.availableCredits}`);
      return { loggedIn: true, name: String(d.displayName ?? ''), detail: parts.join(' · ') };
    },
    loginArgs: ['auth', 'login'],
  },
];

export function skillCliFor(skillName: string): SkillCliPreset | undefined {
  return PRESETS.find((p) => p.skillNames.includes(skillName));
}

function preset(id: string): SkillCliPreset {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw httpError(404, `未知的配套工具：${id}`);
  return p;
}

async function locate(p: SkillCliPreset): Promise<string | null> {
  const onPath = await which(p.command, true);
  if (onPath) return onPath;
  for (const c of p.candidates) if (await exists(c)) return c;
  return null;
}

/** withAccount=false 时只检测安装，不联网查询账号 */
export async function skillCliStatus(id?: string, withAccount = true): Promise<SkillCliView[]> {
  const list = id ? [preset(id)] : PRESETS;
  return Promise.all(
    list.map(async (p): Promise<SkillCliView> => {
      const base = { id: p.id, name: p.name, description: p.description, homepage: p.homepage, skillNames: p.skillNames };
      const exe = await locate(p);
      if (!exe) return { ...base, installed: false };
      try {
        const [version, account] = await Promise.all([p.version(exe), withAccount ? p.account(exe) : Promise.resolve(undefined)]);
        return { ...base, installed: true, path: exe, version, account };
      } catch (e) {
        return { ...base, installed: true, path: exe, error: (e as Error).message };
      }
    }),
  );
}

export async function installSkillCli(id: string): Promise<void> {
  const p = preset(id);
  await openTerminal({
    title: `安装 ${p.name}`,
    cwd: HOME,
    command: 'powershell.exe',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', p.installPs],
  });
}

export async function loginSkillCli(id: string): Promise<void> {
  const p = preset(id);
  const exe = await locate(p);
  if (!exe) throw httpError(400, `${p.name} 尚未安装`);
  await openTerminal({ title: `登录 ${p.name}`, cwd: HOME, command: exe, args: p.loginArgs });
}
