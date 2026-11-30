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
| **模型服务** | API 端点 + 密钥（DeepSeek、智谱 GLM、Z.AI、Gemini、中转站…），声明支持的协议（Anthropic / OpenAI 兼容 / Gemini） |
| **方案** | 工具 × 模型服务 × 模型 × 代理 × 启动参数，一键启动 |
| **代理** | 多组 HTTP 代理；方案选「自动」时国外服务走默认代理、国内服务直连 |

## 安装

从私有仓库安装（不修改全局 registry）：

```bash
npm install -g aicockpit-go --registry http://101.43.39.163/
```

## 使用

```bash
aicockpit-go                 # 打开界面（服务未运行时先在后台启动）
aicockpit-go start           # 后台启动服务（无窗口，关闭终端不影响）
aicockpit-go stop            # 停止服务
aicockpit-go restart         # 重启服务
aicockpit-go status          # 查看服务状态与开机自启状态
aicockpit-go autostart on    # 开启开机自启（off 关闭）
aicockpit-go ui              # 在当前窗口前台运行，关闭窗口即退出（调试用）
aicockpit-go run "Claude + DeepSeek" --cwd D:\proj   # 不开界面，直接启动方案
```

管理服务在后台运行，工具总是在**新的控制台窗口**中启动。界面左侧「服务」页可以查看状态、开关开机自启、重启、停止和查看日志。完整使用说明见「使用文档」。

## 服务与开机自启

- **安装后默认开启**：`npm i -g` 安装后，postinstall 钩子自动开启开机自启并在后台启动服务；升级时会重启旧服务以加载新版本。安装前设置 `AICOCKPIT_NO_AUTOSTART=1` 可跳过。只对 Windows 上的全局安装生效，本地开发时 `npm install` 不受影响。
- **实现方式**：在 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `AICockpit`，指向 `wscript.exe` 和数据目录下的 `autostart.js`，后者以隐藏窗口执行 `node cli.js start`。不需要管理员权限，登录时不会弹出控制台窗口；node 或程序已被删除时，启动器什么也不做。升级 Node 或移动安装目录后，下次启动服务时会自动修正启动项。
- **访问令牌**：保存在 `runtime\token`，重启服务后不变，已打开的网页无需重新授权。
- **卸载前**：npm 7 及以上版本卸载时不会执行清理脚本，请先运行 `aicockpit-go autostart off` 和 `aicockpit-go stop`。

## 技能（Skills）

界面「技能」页汇总各工具 Skill 目录（`<目录>/<名称>/SKILL.md`）里的 Skill，标出每个 Skill 能被哪些工具读到：

| 目录 | 读取的工具 |
|---|---|
| `~/.claude/skills` | Claude Code、opencode（兼容） |
| `~/.config/opencode/skills` | opencode |
| `~/.agents/skills` | Z Code、Z Code CLI |
| `~/.gemini/config/skills` | Antigravity、Antigravity CLI |

- **共享**：在目标目录建一个指向原文件夹的目录联接（junction），更新一处，各工具同步生效。**取消共享**只删除联接。
- **移除**：原文件夹移到 `backups\skills`，并清理指向它的联接。**导入**：从本地文件夹复制。
- **联网安装**：搜索 GitHub（默认列出 `agent-skills` 主题热门仓库），或粘贴 `owner/repo`、仓库 / 子目录地址、`.zip` / `.tar.gz` 链接；列出其中的 Skill，可预览 SKILL.md 后勾选安装。GitHub 来源只下载选中的目录（git trees API + raw 文件），压缩包用系统 `tar.exe` 解压，复制时跳过符号链接。安装后写入 `.aicockpit-source.json` 记录来源，可一键「更新」（旧版本备份）。走默认代理；`GITHUB_TOKEN` 可提高 API 上限。
- **配套工具**：带命令行工具的 Skill（目前是即梦 CLI `dreamina-canvas`）会显示安装版本和登录账号，可直接安装、升级和登录。预设定义在 `src/core/skill-cli.ts`。
- 目录由适配器的 `skillDirs()` 声明，插件适配器同样适用。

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

## 版本号

- **唯一来源是 `package.json` 的 `version`**。`aicockpit-go --version`、启动提示和界面上显示的版本都在运行时从这里读取，代码里没有写死的版本号。
- 遵循语义化版本：修复用 `patch`（0.1.0 → 0.1.1），新功能用 `minor`（→ 0.2.0），不兼容改动用 `major`（→ 1.0.0）。
- 不要手改版本号，统一用发布脚本或 `npm version` 修改：会同时生成提交 `release: vX.Y.Z` 和 tag `vX.Y.Z`，git 历史和仓库里的版本一一对应。
- 同一版本号在仓库里只能发布一次，发布过就不能覆盖。

## 发布到私有仓库

仓库地址写在 `package.json` 的 `publishConfig.registry`（`http://101.43.39.163/`）。`npm publish` 只会发往这里，不会误发到 npm 官方仓库，也不需要改全局 registry。

```bash
npm run release -- patch            # 版本 +0.0.1 → 提交并打 tag → 构建 → 发布
npm run release -- minor --push     # 同上，发布成功后推送提交和 tag
npm run release -- 1.0.0            # 指定版本号
npm run release                     # 不改版本，发布当前版本（仅限首次或未发布过的版本）
npm run release -- --dry-run        # 预演：构建并打包，不改版本、不上传
```

Windows 下也可以直接双击根目录的 **`release.bat`**，在菜单里选择发布方式（当前版本 / patch / minor / major / 指定版本 / 预演），以及是否推送到 GitHub。`release.bat` 以 GBK 编码保存以兼容中文版 cmd，`.gitattributes` 会让 git 在仓库里按 UTF-8 存储。

脚本 `scripts/publish.mjs` 依次执行：

1. 检查仓库连通性和 git 工作区（有未提交改动会中止，可加 `--allow-dirty` 跳过）。
2. 检查登录：未登录时运行 `npm login --auth-type=legacy`，由你在终端输入账号密码。脚本本身不保存任何凭据，登录令牌由 npm 存在 `~/.npmrc`。
3. 运行 `npm run build`（类型检查 + 前后端构建，可用 `--skip-build` 跳过）。
4. 更新版本号，并检查该版本是否已在仓库中存在。
5. `npm publish`。如果失败，会提示如何撤销刚才的版本提交。

其他选项：`--registry <url>`，或用环境变量 `AICOCKPIT_REGISTRY` 临时改用其他仓库。

> 仓库使用 HTTP，账号和令牌会以明文传输。建议给服务器配上 HTTPS。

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
    service.ts        后台服务启停、状态、开机自启
    skills.ts         Skill 扫描、共享（目录联接）、移除、导入
    skill-cli.ts      Skill 配套命令行工具（即梦）
    skill-market.ts   联网安装 Skill（GitHub 搜索 / 仓库 / 压缩包）
    backup.ts         原生配置文件备份/还原
    services.ts       方案启动编排、配置校验
    presets.ts        模型服务预设
  adapters/
    types.ts          ★ ToolAdapter 接口
    registry.ts       内置 + 插件加载
    claude-code.ts
    opencode.ts
    antigravity-cli.ts
    zcode.ts          Z Code CLI（智谱 GLM 官方）
    desktop.ts        桌面应用（Z Code、Antigravity）
  shared/types.ts     前后端共享类型
web/                  Vue 3 + Vite + Tailwind v4
scripts/publish.mjs   发布脚本
scripts/postinstall.mjs  全局安装后开启自启并启动服务
examples/             适配器插件示例
```

## 数据位置

`%LOCALAPPDATA%\AICockpit\`

- `config.json`：代理、模型服务（Key 为 DPAPI 密文）、方案、工作区
- `backups\<工具>\<文件>\`：原生配置文件的自动备份（每个保留 30 份）
- `runtime\`：运行时文件（运行中实例信息 `server.json`、访问令牌 `token`、Claude 运行时 settings）
- `logs\server.log`：后台服务日志（超过 1 MB 时轮转为 `server.old.log`）
- `autostart.js`：开机自启启动器（开启自启时生成）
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

**Antigravity CLI（`agy`）**
- 默认使用官方 Google 账号。选择「Google Gemini API」模型服务时，通过 `--settings` 传入临时设置（`modelProvider: gemini`），Key 走 `GEMINI_API_KEY` 环境变量，不改动用户的 settings.json。
- 会话通过 `agy conversations` 命令列出、恢复（`--conversation`）和删除。

**Z Code CLI（智谱 GLM）**
- 运行 Z Code 安装目录中的 `resources\glm\zcode.cjs`：优先用系统 Node（≥20），没有时用 `ZCode.exe` 内置的运行时。
- 账号和模型由工具自己管理，方案中只能选「官方账号」。代理选「自动」时默认直连。
- 会话从 `~/.zcode/cli/db/db.sqlite` 只读读取，可恢复，不可删除。用量来自同一数据库。

**桌面应用（Z Code、Antigravity）**
- 支持检测（通过开始菜单快捷方式定位）、打开、运行安装包。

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
