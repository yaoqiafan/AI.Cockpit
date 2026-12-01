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
  /** Clash Verge 安装包下载源 */
  clash?: ClashSettings;
  /** npm 镜像源（经 npm 安装/更新的工具使用）；空表示跟随用户的 npm 配置 */
  npmRegistry?: string;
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

// ---------------- Clash Verge ----------------

/** 安装包下载源：cos = 对象存储（默认），mirror = GitHub 加速镜像，github = GitHub 直连 */
export type ClashSource = 'cos' | 'mirror' | 'github';

export interface ClashSettings {
  source: ClashSource;
  /** GitHub 加速镜像前缀，如 https://gh-proxy.com/ */
  mirrorPrefix: string;
  /** 对象存储中安装包的完整地址 */
  cosUrl: string;
}

export interface ClashStatus {
  installed: boolean;
  exePath?: string;
  version?: string;
  running: boolean;
  /** 是否已有配置目录（首次启动后才会生成） */
  initialized: boolean;
  dataDir: string;
  /** 外部控制：verge 开关 + 监听地址 + 密钥是否为非默认值 */
  controller: { enabled: boolean; address?: string; secretSafe: boolean; originAllowed: boolean };
  mixedPort?: number;
  /** 外部控制 API 实测结果 */
  api?: { ok: boolean; version?: string; mode?: string; error?: string };
  /** 代理列表里是否已有指向 Clash 混合端口的条目 */
  proxyId?: string;
  /** 内置安装包版本 */
  bundledVersion: string;
}

export interface ClashGroup {
  name: string;
  type: string;
  now?: string;
  all: string[];
  /** 节点最近一次测得的延迟（ms，0 表示超时/未测） */
  delays: Record<string, number>;
}

export interface ClashInstallJob {
  state: 'idle' | 'downloading' | 'verifying' | 'launched' | 'error';
  source?: ClashSource;
  url?: string;
  received: number;
  total: number;
  error?: string;
}

export interface ClashBackup {
  name: string;
  time: number;
  size: number;
}

// ---------------- 模型服务连通测试 ----------------

export interface ReachResult {
  ms?: number;
  status?: number;
  error?: string;
}

export interface AuthResult {
  ok: boolean;
  status?: number;
  ms?: number;
  model?: string;
  /** 模型列表中是否存在（仅列表方式可判断） */
  modelFound?: boolean;
  /** 归类后的结论，给界面直接显示 */
  verdict: string;
  /** 服务端返回的原始错误摘要 */
  detail?: string;
}

export interface ProtocolCheck {
  url: string;
  direct: ReachResult;
  viaProxy?: ReachResult;
  auth?: AuthResult;
}

export interface ProviderCheck {
  provider: string;
  proxy: string;
  keySet: boolean;
  /** 根据直连/代理可达性给出的建议 */
  proxyAdvice?: string;
  results: Record<string, ProtocolCheck>;
}

// ---------------- 环境体检 ----------------

export interface DoctorItem {
  id: string;
  /** 检查项分组（代理、Clash Verge、npm…） */
  group?: string;
  level: 'ok' | 'info' | 'warn' | 'error';
  title: string;
  detail?: string;
  /** 可处理该问题的页面 */
  link?: string;
  /** 可一键执行的修复动作 id */
  fix?: string;
  fixLabel?: string;
}

// ---------------- MCP ----------------

export type McpToolId = 'claude-code' | 'opencode';

export interface McpServer {
  name: string;
  /** stdio = 本地命令；http / sse = 远程 */
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  /** opencode 中被禁用 */
  disabled?: boolean;
}

export interface McpEntry {
  name: string;
  /** 各工具中的定义（env / headers 的值已隐去） */
  tools: Partial<Record<McpToolId, McpServer>>;
  /** 两个工具中都有但定义不同 */
  differs: boolean;
}

// ---------------- 用量 ----------------

export interface UsageGroup {
  name: string;
  inputTokens: number;
  outputTokens: number;
  /** 缓存创建 + 缓存读取 */
  cacheTokens: number;
  cost: number;
}

export interface UsageDay {
  date: string;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  cost: number;
  models: string[];
}

export interface UsageSummary {
  days: number;
  since: string;
  /** 统计到的工具（claude / opencode） */
  agents: string[];
  totalCost: number;
  totalInput: number;
  totalOutput: number;
  totalCache: number;
  daily: UsageDay[];
  byModel: UsageGroup[];
  byProvider: UsageGroup[];
  /** ccusage 没有价格的模型（费用按 0 计） */
  unpricedModels: string[];
}

// ---------------- 配置迁移 ----------------

export interface MigrationBundle {
  format: 'aicockpit-go/config-bundle';
  version: 1;
  exportedAt: string;
  appVersion: string;
  /** 是否含用密码加密的密钥 */
  withKeys: boolean;
  proxies: ProxyEntry[];
  defaultProxyId?: string;
  /** apiKeyEnc 不导出；设了密码时含 apiKeySealed */
  providers: Array<Omit<ProviderRecord, 'apiKeyEnc'> & { apiKeySealed?: string }>;
  plans: Plan[];
  workspaces: Workspace[];
  npmRegistry?: string;
  clash?: ClashSettings;
}
