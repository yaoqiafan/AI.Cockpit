import path from 'node:path';
import { fileVersion, findAppExe } from '../core/apps.js';
import { exists } from '../core/fsutil.js';
import { exeOverride } from '../core/overrides.js';
import { HOME } from '../core/paths.js';
import type { SkillDirSpec, ToolAdapter } from './types.js';

// =========================================================
//  桌面程序适配器工厂：检测（默认路径 / 开始菜单快捷方式 / 用户指定路径）、
//  版本（exe 文件版本）、启动（不开控制台窗口，注入代理环境变量）、
//  本地安装（运行安装包 .exe）。
// =========================================================

const LOCAL_PROGRAMS = path.join(process.env.LOCALAPPDATA ?? path.join(HOME, 'AppData', 'Local'), 'Programs');

interface DesktopDef {
  id: string;
  name: string;
  description: string;
  homepage?: string;
  exeName: string;
  candidates: string[];
  defaultUseProxy: boolean;
  skillDirs?: SkillDirSpec[];
}

function desktopApp(d: DesktopDef): ToolAdapter {
  const locate = async () => {
    const o = exeOverride(d.id);
    if (o) return (await exists(o)) ? o : null;
    return findAppExe(d.exeName, d.candidates);
  };
  return {
    id: d.id,
    name: d.name,
    kind: 'desktop',
    description: d.description,
    homepage: d.homepage,
    command: d.exeName,
    protocols: [],
    defaultUseProxy: d.defaultUseProxy,
    skillDirs: d.skillDirs ? () => d.skillDirs! : undefined,

    async detect() {
      const p = await locate();
      if (!p) return { installed: false };
      return { installed: true, path: p, version: await fileVersion(p) };
    },

    // 运行官方安装包（通用规则：.exe 直接执行）
    localInstallTypes: ['.exe'],

    async buildLaunch() {
      const p = await locate();
      if (!p) throw new Error(`${d.name} 未安装`);
      return { command: p, args: [], gui: true };
    },
  };
}

export const zcodeDesktop = desktopApp({
  id: 'zcode',
  name: 'Z Code',
  description: '智谱官方 AI 编程桌面应用（ADE），内置 GLM 模型与 Z Code CLI',
  homepage: 'https://zcode-ai.com',
  exeName: 'ZCode.exe',
  candidates: [path.join(LOCAL_PROGRAMS, 'ZCode', 'ZCode.exe')],
  defaultUseProxy: false,
  // 与 Z Code CLI 共用同一引擎
  skillDirs: [{ path: path.join(HOME, '.agents', 'skills'), source: '与 Z Code CLI 相同（实测）' }],
});

export const antigravityApp = desktopApp({
  id: 'antigravity-app',
  name: 'Antigravity',
  description: 'Google Antigravity 桌面应用（智能体编程平台）',
  homepage: 'https://antigravity.google',
  exeName: 'Antigravity.exe',
  candidates: [path.join(LOCAL_PROGRAMS, 'antigravity', 'Antigravity.exe')],
  defaultUseProxy: true,
  skillDirs: [{ path: path.join(HOME, '.gemini', 'config', 'skills'), source: 'Antigravity 内置说明：全局配置 ~/.gemini/config' }],
});
