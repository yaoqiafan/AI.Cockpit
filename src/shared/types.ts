// =========================================================
//  前后端共享的数据结构（web 端通过相对路径直接引用）
// =========================================================

/** 模型服务对外暴露的协议 */
export type Protocol = 'anthropic' | 'openai' | 'gemini';

export const PROTOCOLS: Protocol[] = ['anthropic', 'openai', 'gemini'];

export interface ProxyEntry {
  id: string;
  name: string;
  host: string;
  port: number;
}

/**
 * 代理模式:
 *  - 'auto'  按模型服务的 useProxy 决定（无模型服务时用默认代理）
 *  - 'none'  强制直连（清除继承的 HTTP(S)_PROXY）
 *  - 其他    指定代理的 id
 */
export type ProxyMode = 'auto' | 'none' | string;

/** 模型服务（落盘形态，apiKey 以 DPAPI 加密存储） */
export interface ProviderRecord {
  id: string;
  name: string;
  presetId?: string;
  endpoints: Partial<Record<Protocol, string>>;
  apiKeyEnc?: string;
  /** 脱敏后的 key 提示（如 sk-a****f3c2），保存时生成，避免每次列表都解密 */
  apiKeyHint?: string;
  models: string[];
  /** 访问该服务是否需要走代理（国内服务通常为 false） */
  useProxy: boolean;
  /** opencode 内置 provider id（如 deepseek / zai-coding-plan），用于拼接 provider/model */
  opencodeProviderId?: string;
  /** opencode 读取该服务 key 的环境变量名（如 DEEPSEEK_API_KEY），可空 */
  opencodeEnvKey?: string;
  notes?: string;
}

/** 返回给前端的模型服务（不含密文） */
export type ProviderView = Omit<ProviderRecord, 'apiKeyEnc'> & { apiKeySet: boolean };

/** 方案 = 工具 × 模型服务 × 代理 × 参数 */
export interface Plan {
  id: string;
  name: string;
  toolId: string;
  providerId?: string;
  model?: string;
  /** Claude Code 的小模型（haiku 档） */
  smallModel?: string;
  proxy: ProxyMode;
  workspace?: string;
  args: string[];
  options?: Record<string, unknown>;
}

export interface Workspace {
  path: string;
  name: string;
}

export interface AppConfig {
  version: 1;
  proxies: ProxyEntry[];
  defaultProxyId?: string;
  providers: ProviderRecord[];
  plans: Plan[];
  workspaces: Workspace[];
  lastWorkspace?: string;
  /** 工具可执行文件路径覆盖（工具不在 PATH 中时使用） */
  toolOverrides?: Record<string, { exePath?: string }>;
  settings: {
    port: number;
  };
}

// ---------------- 工具适配器相关的视图类型 ----------------

export interface Capabilities {
  install: boolean;
  update: boolean;
  config: boolean;
  sessions: boolean;
  /** 会话是否支持删除（有的工具只能只读列出） */
  sessionDelete: boolean;
  accounts: boolean;
  usage: boolean;
  models: boolean;
  localInstall: boolean;
}

export interface DetectResult {
  installed: boolean;
  version?: string;
  path?: string;
  error?: string;
}

export type ConfigFormat = 'json' | 'jsonc' | 'toml' | 'text' | 'markdown';

export interface ConfigFileInfo {
  id: string;
  label: string;
  path: string;
  format: ConfigFormat;
  exists?: boolean;
}

export interface SessionInfo {
  id: string;
  title: string;
  cwd?: string;
  updated: number;
  created?: number;
  size?: number;
}

export interface AccountInfo {
  label: string;
  detail?: string;
  state: 'ok' | 'none' | 'unknown';
}

export interface ToolView {
  id: string;
  name: string;
  kind: 'cli' | 'desktop';
  description: string;
  homepage?: string;
  protocols: Protocol[];
  capabilities: Capabilities;
  builtin: boolean;
  detect?: DetectResult;
  /** 用户指定的可执行文件路径 */
  exeOverride?: string;
  /** 未选模型服务（官方账号）时，代理“自动”是否走默认代理 */
  defaultUseProxy: boolean;
  /** 默认命令名（用于提示） */
  command?: string;
  /** 支持的本地安装包扩展名，如 ['.tgz', '.exe'] */
  localInstallTypes: string[];
}

export interface ProviderPreset {
  presetId: string;
  name: string;
  endpoints: Partial<Record<Protocol, string>>;
  models: string[];
  useProxy: boolean;
  opencodeProviderId?: string;
  opencodeEnvKey?: string;
  notes?: string;
}

// ================= 技能（Skills） =================

/** 一个 Skill 目录（<目录>/<skill名>/SKILL.md）及读取它的工具 */
export interface SkillRootView {
  id: string;
  /** 显示用：相对用户主目录，如 ~/.claude/skills */
  label: string;
  path: string;
  exists: boolean;
  tools: Array<{ id: string; name: string; source?: string }>;
}

/** Skill 在某个目录中的一个位置 */
export interface SkillLocation {
  rootId: string;
  path: string;
  /** 目录联接 / 符号链接（由共享产生） */
  link: boolean;
  linkTarget?: string;
  /** 链接目标已不存在 */
  broken?: boolean;
  /** 由其他程序管理（如 Claude 云端同步的子目录），只读 */
  managed?: string;
}

export interface SkillView {
  /** 以实际目录区分同一个 Skill 的多个位置 */
  key: string;
  name: string;
  description: string;
  /** 实际目录（链接解析后） */
  realPath: string | null;
  locations: SkillLocation[];
  /** 能读到该 Skill 的工具 id */
  visibleTo: string[];
  /** 关联的配套 CLI 预设 id（如即梦） */
  cliId?: string;
  /** 联网安装时记录的来源（.aicockpit-source.json） */
  origin?: { type: 'github' | 'archive'; repo?: string; ref?: string; path?: string; url?: string; installedAt?: string };
}

export interface SkillCliView {
  id: string;
  name: string;
  description: string;
  homepage?: string;
  skillNames: string[];
  installed: boolean;
  path?: string;
  version?: string;
  error?: string;
  account?: {
    loggedIn: boolean;
    name?: string;
    detail?: string;
  };
}
