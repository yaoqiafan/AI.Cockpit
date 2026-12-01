import type {
  AccountInfo,
  Capabilities,
  ConfigFileInfo,
  DetectResult,
  Plan,
  Protocol,
  ProviderRecord,
  SessionInfo,
} from '../shared/types.js';

// =========================================================
//  工具适配器接口 —— 接入新 AI 工具只需实现这个接口。
//
//  内置适配器在 src/adapters/ 下；用户插件放到
//  %LOCALAPPDATA%\AICockpit\adapters\*.mjs，默认导出一个
//  ToolAdapter 对象即可被自动加载（见 registry.ts）。
//
//  可选成员缺失时，Web 界面会自动隐藏对应功能。
// =========================================================

export interface LaunchContext {
  plan?: Plan;
  provider?: ProviderRecord;
  /** 已解密的 API Key（仅在内存中流转） */
  apiKey?: string;
  cwd: string;
  /** 恢复指定会话 */
  resumeId?: string;
  /** 继续最近会话 */
  continueLast?: boolean;
  /** 本次启动是否注入了代理（供需要区分的工具使用） */
  proxyUrl?: string;
}

/** 由适配器生成、由 core 在新终端窗口里执行的命令 */
export interface LaunchSpec {
  command: string;
  args: string[];
  env?: Record<string, string | null>;
  /** 启动前展示给用户的提示（如“已改写全局配置”） */
  notes?: string[];
  /** GUI 程序：直接启动，不开控制台窗口 */
  gui?: boolean;
}

/** 在新终端窗口执行的一次性命令（安装/更新/登录），可附带环境变量 */
export interface ToolCommand {
  command: string;
  args: string[];
  env?: Record<string, string | null>;
  /** 命令内部会调用 npm 下载：注入「工具」页选择的 npm 镜像源 */
  npm?: boolean;
}

type MaybePromise<T> = T | Promise<T>;

export interface ToolAdapter {
  id: string;
  name: string;
  kind: 'cli' | 'desktop';
  description: string;
  homepage?: string;
  /** 该工具能接入的模型服务协议 */
  protocols: Protocol[];
  /** 主命令名（走 PATH），用于提示和可执行文件路径覆盖 */
  command?: string;
  /**
   * 方案未选模型服务（用官方账号）且代理为“自动”时是否走默认代理。
   * 默认 true；国内工具（如智谱 Z Code）设为 false。
   */
  defaultUseProxy?: boolean;

  detect(): Promise<DetectResult>;

  /** 安装 / 更新命令：在新终端窗口执行，用户可看到进度 */
  installCommand?(): MaybePromise<ToolCommand>;
  updateCommand?(): MaybePromise<ToolCommand>;
  /** 查询可更新到的最新版本（如 npm 上的最新版）；缺省时界面不判断是否有更新 */
  latestVersion?(): Promise<string>;

  /**
   * 本地安装包（离线安装）。localInstallTypes 声明支持的扩展名；
   * localInstall 返回安装命令，返回 null 时 core 按通用规则处理
   * （.tgz → npm install -g，.msi → msiexec）。
   */
  localInstallTypes?: string[];
  localInstall?(file: string): ToolCommand | null;

  buildLaunch(ctx: LaunchContext): Promise<LaunchSpec>;

  /** 工具原生配置文件；读写、校验、备份/还原由 core 统一处理 */
  configFiles?(): ConfigFileInfo[];

  sessions?: {
    list(opts: { cwd?: string; workspaces: string[] }): Promise<SessionInfo[]>;
    /** 缺省表示只读（不支持删除） */
    remove?(id: string, session?: SessionInfo): Promise<void>;
  };

  accounts?: {
    status(): Promise<AccountInfo[]>;
    /** 登录命令，在新终端窗口执行 */
    loginCommand(): MaybePromise<ToolCommand>;
  };

  /** 用量统计（纯文本） */
  usage?(): Promise<string>;

  /** 列出该工具可用的模型 id，供方案编辑时选择 */
  listModels?(): Promise<string[]>;

  /**
   * 方案在当前环境下的冲突/风险提示（如用户全局配置里写死了
   * 会覆盖注入值的字段），返回空数组表示无问题。
   */
  checkPlan?(ctx: LaunchContext): Promise<string[]>;

  /**
   * 用户级 Skill 目录（结构为 <目录>/<skill名>/SKILL.md），供「技能」页判断
   * 某个 Skill 能被哪些工具读到，以及共享到哪里。source 说明依据（实测 / 官方文档）。
   */
  skillDirs?(): SkillDirSpec[];
}

export interface SkillDirSpec {
  path: string;
  source?: string;
}

export function capabilitiesOf(a: ToolAdapter): Capabilities {
  return {
    install: !!a.installCommand,
    update: !!a.updateCommand,
    config: !!a.configFiles,
    sessions: !!a.sessions,
    sessionDelete: !!a.sessions?.remove,
    accounts: !!a.accounts,
    usage: !!a.usage,
    models: !!a.listModels,
    localInstall: (a.localInstallTypes?.length ?? 0) > 0,
  };
}
