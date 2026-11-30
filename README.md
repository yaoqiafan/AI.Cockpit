# aicockpit-go

AI 编程工具统一驾驶舱。用一个本地 Web 界面管理多个 AI 编程工具的安装、配置、会话、账号、模型服务与代理。

当前内置：

- 终端工具：**Claude Code**、**opencode**、**Antigravity CLI**（`agy`）、**Z Code CLI**（智谱 GLM 官方，随 Z Code 桌面版提供）
- 桌面应用：**Z Code**、**Antigravity**

其他工具通过适配器插件接入。

## 核心概念

| 概念 | 说明 |
|---|---|
| **工具** | 终端工具或桌面程序（Claude Code、opencode…），负责安装、更新、启动、原生配置、会话、账号、用量 |
| **模型服务** | API 端点 + 密钥（DeepSeek、智谱 GLM、Z.AI、中转站…），声明支持的协议（Anthropic / OpenAI 兼容） |
| **方案** | 工具 × 模型服务 × 模型 × 代理 × 启动参数，一键启动 |
| **代理** | 多组 HTTP 代理；方案选「自动」时国外服务走默认代理、国内服务直连 |

## 使用

```bash
aicockpit-go                 # 启动服务并打开浏览器（已在运行则直接打开）
aicockpit-go ui --port 18000 --no-open
aicockpit-go run "Claude + DeepSeek" --cwd D:\proj   # 不开界面，直接启动方案
```

工具总是在**新的控制台窗口**中启动，服务本身只负责管理。完整使用说明见界面左侧的「使用文档」。

## 本地安装（离线）

在「工具 → 安装」中提供两种方式：

- **本地安装包**：Claude Code 支持原生版 `claude.exe`（复制到 `~/.local/bin` 并加入用户 PATH，不联网）和 npm 的 `.tgz` 包；opencode 支持 `.tgz`。由适配器的 `localInstallTypes` / `localInstall` 声明，通用规则为 `.tgz` → `npm install -g`，`.msi` → `msiexec`。
- **指定可执行文件路径**：工具不在 PATH 中时（免安装版、自定义目录），直接指定 exe，所有操作改用该路径。opencode 离线时推荐这种方式。

## 开发

```bash
npm install
npm run dev:server   # 后端（tsx watch，固定端口 17860、token=dev）
npm run dev:web      # 前端（vite，http://127.0.0.1:5173，/api 代理到后端）
npm run build        # 产物：dist/（后端）+ dist/web/（前端）
```

测试时可用 `AICOCKPIT_HOME` 环境变量把数据目录指向临时位置。

## 目录结构

```
src/
  cli.ts              命令行入口
  server/             Fastify：本机监听、Host 校验、token 鉴权、REST API
  core/               与工具无关的通用能力
    store.ts          config.json 读写（串行化 + 原子写）
    secrets.ts        DPAPI 加密 API Key
    proxy.ts          代理解析与测试
    terminal.ts       新窗口启动、文件夹选择、打开浏览器
    backup.ts         原生配置文件备份/还原
    services.ts       方案启动编排、配置校验
    presets.ts        模型服务预设
  adapters/
    types.ts          ★ ToolAdapter 接口
    registry.ts       内置 + 插件加载
    claude-code.ts
    opencode.ts
  shared/types.ts     前后端共享类型
web/                  Vue 3 + Vite + Tailwind v4
examples/             适配器插件示例
```

## 数据位置

`%LOCALAPPDATA%\AICockpit\`

- `config.json`：代理、模型服务（Key 为 DPAPI 密文）、方案、工作区
- `backups\<工具>\<文件>\`：原生配置文件的自动备份（每个保留 30 份）
- `runtime\`：运行时文件（服务端口/token、Claude 运行时 settings）
- `adapters\`：用户插件

## 各工具的接入方式

**Claude Code**
- 不改写 `~/.claude/settings.json`。端点和模型写入运行时 settings，通过 `--settings` 传入（优先级高于用户设置）；Token 只经进程环境变量传递。
- 如果用户设置的 `env` 里写死了 `ANTHROPIC_AUTH_TOKEN`，启动前会提示冲突。
- 会话读取 `~/.claude/projects/*/*.jsonl`；恢复用 `--resume`；用量统计用 `ccusage`。

**opencode（v2）**
- 会话一律走 `opencode session` 命令，不直接读写 `opencode.db`。
- 没有 `--model` 参数，也不支持 `OPENCODE_CONFIG`。方案里的模型会写入全局 `opencode.jsonc` 的 `model` 字段：用 jsonc-parser 修改，保留注释，改前自动备份。
- 需要注入代理或密钥时，自动加 `--standalone`。默认的后台服务拿不到前台进程的环境变量。
- 账号走 `opencode auth list/login`。

## 接入新工具

实现 `src/adapters/types.ts` 中的 `ToolAdapter`：

- 内置：在 `src/adapters/` 新建文件，并在 `registry.ts` 的 `builtins` 中注册。
- 插件：参考 `examples/example-adapter.mjs`，放到 `%LOCALAPPDATA%\AICockpit\adapters\` 后在界面上重新加载。

可选能力（`installCommand`、`configFiles`、`sessions`、`accounts`、`usage`、`listModels`、`checkPlan`）缺失时，界面会自动隐藏对应功能。

## 安全

- 只监听 `127.0.0.1`，拒绝非本机 Host 头（防 DNS rebinding）。
- 每次启动生成随机 token，API 请求必须携带。
- API Key 用 DPAPI（CurrentUser）加密，界面只显示脱敏后的提示。
- 登录流程交给工具自己在终端完成，本程序不接触账号密码。
