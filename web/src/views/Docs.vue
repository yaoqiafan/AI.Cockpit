<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { store } from '../store';

// 目录。路由用的是 hash 模式，不能用 href="#xxx" 锚点，改为 scrollIntoView
const toc = [
  { id: 'start', label: '快速开始' },
  { id: 'concepts', label: '核心概念' },
  { id: 'plans', label: '方案与启动' },
  { id: 'providers', label: '模型服务' },
  { id: 'proxy', label: '代理' },
  { id: 'clash', label: 'Clash Verge' },
  { id: 'sessions', label: '会话历史' },
  { id: 'tools', label: '工具管理' },
  { id: 'mcp', label: 'MCP 服务' },
  { id: 'usage', label: '用量汇总' },
  { id: 'doctor', label: '环境体检' },
  { id: 'skills', label: '技能（Skills）' },
  { id: 'offline', label: '本地安装（离线）' },
  { id: 'claude', label: 'Claude Code 说明' },
  { id: 'opencode', label: 'opencode 说明' },
  { id: 'agy', label: 'Antigravity 说明' },
  { id: 'zcode', label: 'Z Code / GLM 说明' },
  { id: 'service', label: '服务与开机自启' },
  { id: 'cli', label: '命令行' },
  { id: 'plugin', label: '接入新工具（插件）' },
  { id: 'data', label: '数据与安全' },
  { id: 'faq', label: '常见问题' },
];

const current = ref('start');

function go(id: string) {
  document.getElementById('doc-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let observer: IntersectionObserver | null = null;
onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) current.value = vis[0].target.id.slice(4);
    },
    { rootMargin: '-80px 0px -60% 0px' },
  );
  toc.forEach((t) => {
    const el = document.getElementById('doc-' + t.id);
    if (el) observer!.observe(el);
  });
});
onUnmounted(() => observer?.disconnect());
</script>

<template>
  <div class="grid gap-8 lg:grid-cols-[200px_1fr]">
    <!-- 目录 -->
    <nav class="hidden lg:block">
      <div class="sticky top-20 space-y-0.5">
        <div class="sec-title mb-2">目录</div>
        <button
          v-for="t in toc"
          :key="t.id"
          class="block w-full rounded px-2 py-1 text-left text-sm transition-colors"
          :class="current === t.id ? 'bg-accent/10 text-accent' : 'text-ink-2 hover:text-ink'"
          @click="go(t.id)"
        >
          {{ t.label }}
        </button>
      </div>
    </nav>

    <article class="doc min-w-0">
      <!-- 快速开始 -->
      <section id="doc-start">
        <h2>快速开始</h2>
        <ol>
          <li>
            <b>检查工具</b>：打开「<RouterLink to="/tools">工具</RouterLink>」，确认 Claude Code / opencode 已安装。未安装可在线安装，内网机器用
            <a @click="go('offline')">本地安装</a>。
          </li>
          <li><b>配置代理</b>：「<RouterLink to="/proxies">代理</RouterLink>」中默认有 <code>127.0.0.1:7890</code>，点「测试」确认能拿到出口 IP。</li>
          <li><b>添加工作区</b>：「<RouterLink to="/workspaces">工作区</RouterLink>」添加常用项目目录。</li>
          <li>
            <b>（可选）添加模型服务</b>：要用 DeepSeek、GLM 等第三方模型时，在「<RouterLink to="/providers">模型服务</RouterLink>」选预设、填 API Key。
            只用官方账号可跳过。
          </li>
          <li><b>创建方案</b>：「<RouterLink to="/plans">方案</RouterLink>」中组合工具 + 模型服务 + 模型，保存后在「驾驶舱」一键启动。</li>
        </ol>
        <p class="tip">
          管理服务在<b>后台</b>运行（没有窗口），关闭终端和网页都不影响；工具总是在<b>新的控制台窗口</b>中启动。服务的启停与开机自启见
          <a @click="go('service')">服务与开机自启</a>。
        </p>
      </section>

      <!-- 核心概念 -->
      <section id="doc-concepts">
        <h2>核心概念</h2>
        <table>
          <tbody>
            <tr><th>工具</th><td>终端编程工具或桌面应用：Claude Code、opencode、Antigravity CLI、Z Code CLI，以及 Z Code、Antigravity 桌面版。负责安装、更新、原生配置文件、会话、账号、用量。</td></tr>
            <tr><th>模型服务</th><td>一个 API 端点 + 密钥，如 DeepSeek、智谱 GLM Coding Plan、Z.AI、中转站。声明支持的协议：Anthropic 兼容 / OpenAI 兼容。</td></tr>
            <tr><th>方案</th><td>工具 × 模型服务 × 模型 × 代理 × 启动参数。例如「Claude Code + DeepSeek」「opencode + GLM」。</td></tr>
            <tr><th>代理</th><td>可保存多组 HTTP 代理，有一个「默认代理」。</td></tr>
            <tr><th>工作区</th><td>常用项目目录。方案未固定目录时，使用驾驶舱中选择的「当前工作区」。</td></tr>
          </tbody>
        </table>
      </section>

      <!-- 方案 -->
      <section id="doc-plans">
        <h2>方案与启动</h2>
        <ul>
          <li><b>模型服务</b>选「官方账号 / 工具自身配置」时，工具按自己的登录状态和配置运行，aicockpit-go 只负责代理和工作目录。</li>
          <li>下拉框只列出与工具<b>协议兼容</b>的模型服务：Claude Code 需要 Anthropic 兼容端点。</li>
          <li><b>模型</b>可以手填，也可从模型服务的「常用模型」或工具自带的模型列表中选择。</li>
          <li><b>固定工作目录</b>：设置后该方案总在这个目录启动；否则使用驾驶舱的当前工作区。</li>
          <li>驾驶舱的「继续」按钮会恢复该工具在该目录下最近一次会话。</li>
          <li>启动前会检查冲突，例如 Key 未设置、全局配置写死了会覆盖注入值的字段；有问题会弹窗提示，可选择仍然启动。</li>
        </ul>
      </section>

      <!-- 模型服务 -->
      <section id="doc-providers">
        <h2>模型服务</h2>
        <p>新建时先选预设，端点会自动填好。预设仅作默认值，<b>请以各家官方文档为准</b>。</p>
        <table>
          <thead><tr><th>预设</th><th>用于 Claude Code</th><th>用于 opencode</th></tr></thead>
          <tbody>
            <tr><td>DeepSeek</td><td>Anthropic 兼容端点 <code>/anthropic</code></td><td>内置 provider <code>deepseek</code>，Key 可经 <code>DEEPSEEK_API_KEY</code> 注入</td></tr>
            <tr><td>智谱 GLM Coding Plan</td><td>Anthropic 兼容端点</td><td>内置 provider，Key 建议用 <code>opencode auth login</code> 登录</td></tr>
            <tr><td>智谱开放平台（按量）</td><td>—（仅 OpenAI 兼容）</td><td>内置 provider <code>zhipuai</code></td></tr>
            <tr><td>Z.AI Coding Plan</td><td>Anthropic 兼容端点</td><td>内置 provider <code>zai-coding-plan</code></td></tr>
            <tr><td>Google Gemini API</td><td colspan="2">仅用于 Antigravity CLI 的 API Key 模式（Gemini 兼容端点）</td></tr>
            <tr><td>自定义 / 中转站</td><td colspan="2">手动填写端点与模型</td></tr>
          </tbody>
        </table>
        <ul>
          <li><b>API Key</b> 用 Windows DPAPI 加密后保存，只有当前 Windows 账号能解密；界面只显示脱敏后的提示，编辑时留空表示不修改。</li>
          <li><b>需要走代理</b>：国外服务勾选，国内服务（DeepSeek、智谱）不勾选。方案代理为「自动」时据此决定。</li>
          <li>
            <b>测试</b>：除了检查端点能否连上（分别测直连和经默认代理，并给出「是否需要代理」的建议），还会用真实请求验证密钥与模型：
            Anthropic 端点发一个 <code>max_tokens=1</code> 的请求；OpenAI 端点先查模型列表，列表里没有再发一个最小请求；Gemini 端点查模型列表。
            结果归类为密钥无效、余额不足、限流、模型不存在、端点路径不对等，会消耗极少量 token。卡片上可选择测试哪个模型。
          </li>
          <li>「<RouterLink to="/plans">方案</RouterLink>」列表的「测试」按方案里的模型验证它的模型服务。</li>
        </ul>
      </section>

      <!-- 代理 -->
      <section id="doc-proxy">
        <h2>代理</h2>
        <ul>
          <li>方案的代理选项：<b>自动</b>，需要代理的服务和官方账号走默认代理，其他直连；<b>直连</b>，强制不走代理，并清除继承来的代理变量；或<b>指定某个代理</b>。</li>
          <li>启动时注入 <code>HTTPS_PROXY</code> / <code>HTTP_PROXY</code>，并设置 <code>NO_PROXY=localhost,127.0.0.1</code>。</li>
          <li>「测试」会检查端口连通性，并经代理请求 ipinfo.io，显示耗时、出口 IP 与归属地。</li>
          <li>在线安装、更新、登录等一次性命令使用默认代理。</li>
          <li>进入代理页时会测试全部代理，一个都不可用时页面顶部会提示，可用下方的 Clash Verge 面板处理。</li>
        </ul>
      </section>

      <!-- Clash -->
      <section id="doc-clash">
        <h2>Clash Verge</h2>
        <ul>
          <li><b>安装</b>：未安装时可下载 Clash Verge Rev v2.5.10 并打开正常安装界面。下载源可切换：对象存储（默认）、GitHub 加速镜像（前缀可改）、GitHub 直连；下载走直连，下完必须与官方 SHA-256 一致才会运行。</li>
          <li>
            <b>下发配置</b>：开启外部控制（<code>127.0.0.1:9097</code>）、把默认密钥 <code>set-your-secret</code> 换成随机密钥、允许本服务访问。
            Verge 运行中会用内存里的配置覆盖文件，所以要先关闭 Verge、写入后再启动；每次都会弹窗确认，写入前自动备份。
          </li>
          <li><b>添加为代理</b>：把 Clash 的混合端口加入代理列表并设为默认。</li>
          <li><b>模式切换</b>：立即对内核生效并断开现有连接，同时写入 Verge 的设置并重启 Verge。否则 Verge 界面仍显示旧模式，刷新订阅时还会被改回去。</li>
          <li><b>节点与延迟</b>：切换策略组节点、一键测延迟。外部控制由本服务后台调用，密钥不经过浏览器。</li>
          <li><b>导入订阅</b>：通过 Verge 的 <code>clash://install-config</code> 交给 Verge 自己下载保存，订阅链接不经本服务存储。</li>
          <li><b>配置备份</b>：格式与 Verge「本地备份」相同（含订阅，请勿外传），可恢复本机备份或从文件恢复（如另一台电脑导出的备份）。</li>
        </ul>
      </section>

      <!-- 会话 -->
      <section id="doc-sessions">
        <h2>会话历史</h2>
        <ul>
          <li>「<RouterLink to="/sessions">会话历史</RouterLink>」汇总所有工具的会话，按更新时间倒序，可按工具、工作区、关键词筛选。</li>
          <li><b>恢复</b>：在会话原目录打开新窗口继续。页面顶部可为每个工具选择恢复时用哪个方案，以保持原来的模型服务。</li>
          <li><b>批量删除</b>：勾选后点「删除所选」。<b>清理旧会话</b>：删除当前筛选结果中 N 天前的会话。删除不可撤销。</li>
          <li>Claude Code 只读取最近 300 个会话文件，以保证列表加载速度。</li>
        </ul>
      </section>

      <!-- 工具 -->
      <section id="doc-tools">
        <h2>工具管理</h2>
        <p>「<RouterLink to="/tools">工具</RouterLink>」→「管理」进入工具详情，按能力显示以下标签页：</p>
        <ul>
          <li><b>安装</b>：查看安装状态，可在线安装或更新、<a @click="go('offline')">本地安装</a>、指定可执行文件路径。</li>
          <li>
            <b>配置</b>：直接编辑工具的原生配置文件。保存前会校验 JSON / JSONC 格式，并自动备份原文件（每个文件保留最近 30 份）；右侧可预览和还原备份。编辑框内
            <kbd>Ctrl</kbd>+<kbd>S</kbd> 保存。
          </li>
          <li><b>账号</b>：查看登录状态；「登录」会在新窗口中由工具自己完成，aicockpit-go 不接触账号密码。</li>
          <li><b>用量</b>：Claude Code 使用 <code>ccusage</code>（首次运行需要下载），opencode 使用 <code>opencode stats</code>。</li>
          <li>
            <b>更新检测</b>：opencode、Claude Code 查 npm 上的最新版本，Antigravity CLI 查官方安装脚本用的版本清单；只有确实有新版本时才提示并显示「更新」按钮。
            Z Code、Antigravity 桌面版自带自动更新，不做检测。更新前会弹窗确认。
          </li>
          <li>
            <b>npm 镜像源</b>：「工具」页可选 npm 官方 / npmmirror / 腾讯云 / 华为云 / 自定义，支持测速，作用于 opencode 的在线安装、更新和版本查询。
            通过 <code>npm_config_registry</code> 注入，不改 <code>.npmrc</code>；Claude Code 原生版走官方渠道，不受影响。
          </li>
        </ul>
      </section>

      <!-- MCP -->
      <section id="doc-mcp">
        <h2>MCP 服务</h2>
        <ul>
          <li>「<RouterLink to="/mcp">MCP</RouterLink>」汇总 Claude Code（用户级 <code>~/.claude.json</code>）与 opencode（<code>opencode.jsonc</code>）的 MCP 服务，可新增、同步到另一个工具、删除。</li>
          <li>Claude Code 通过官方命令 <code>claude mcp add-json / remove --scope user</code> 写入，不直接改 <code>~/.claude.json</code>；opencode 写入 <code>mcp.servers</code>，保留注释并先备份。</li>
          <li>页面只显示环境变量、请求头的键名（值可能含密钥），同步时按原值复制。修改后需重启对应工具。</li>
        </ul>
      </section>

      <!-- 用量 -->
      <section id="doc-usage">
        <h2>用量汇总</h2>
        <p>「<RouterLink to="/usage">用量</RouterLink>」用 ccusage 读取本机各工具（Claude Code、opencode、Antigravity、Z Code）的会话日志，按模型服务、按模型、按天汇总 token 与估算费用。模型名与「模型服务」里登记的模型匹配来归类；没有价格数据的模型费用按 0 计。</p>
      </section>

      <!-- 体检 -->
      <section id="doc-doctor">
        <h2>环境体检</h2>
        <p>
          「<RouterLink to="/doctor">环境体检</RouterLink>」一键检查：代理可用性、Clash 运行与默认密钥、同一工具多份安装（如原生 claude.exe 与 npm 版并存）、
          工具与本服务的更新、opencode 后台服务版本是否与命令行一致（可一键重启服务）、npm 写死的代理与当前源、私服可达性、方案引用已删除的模型服务或缺少密钥、Node 版本。
          结果按严重程度排序，附「去处理」链接。
        </p>
      </section>

      <!-- 技能 -->
      <section id="doc-skills">
        <h2>技能（Skills）</h2>
        <p>
          Skill 是一个包含 <code>SKILL.md</code> 的文件夹，教编程助手完成某类任务（例如调用即梦生成图片）。各工具从各自的用户级目录读取，同一个 Skill
          放在一个目录里，只有读取那个目录的工具能用：
        </p>
        <table>
          <thead>
            <tr><th>目录</th><th>读取它的工具</th><th>依据</th></tr>
          </thead>
          <tbody>
            <tr><td><code>~/.claude/skills</code></td><td>Claude Code、opencode</td><td>官方文档（opencode 兼容 Claude 目录）</td></tr>
            <tr><td><code>~/.config/opencode/skills</code></td><td>opencode</td><td>官方文档</td></tr>
            <tr><td><code>~/.agents/skills</code></td><td>Z Code、Z Code CLI</td><td>实测（zcode skills list）</td></tr>
            <tr><td><code>~/.gemini/config/skills</code></td><td>Antigravity、Antigravity CLI</td><td>Antigravity 内置说明</td></tr>
          </tbody>
        </table>
        <ul>
          <li><b>共享</b>：在目标目录创建指向原文件夹的<b>目录联接</b>（不需要管理员权限）。原 Skill 升级后所有工具同步生效，不会复制出多份。</li>
          <li><b>取消共享</b>：只删除联接，原文件夹不受影响。</li>
          <li><b>移除</b>：把原文件夹移到 AI Cockpit 的 <code>backups\skills</code>，并删除所有指向它的联接；需要时可从备份移回。</li>
          <li><b>导入</b>：从本地文件夹复制一个 Skill 到选定目录。</li>
          <li>
            <b>联网安装</b>：打开后默认列出 GitHub 上 <code>agent-skills</code> 主题的热门仓库，也可以输入关键词搜索，或直接粘贴
            <code>owner/repo</code>、仓库地址、<code>…/tree/main/skills/pdf</code> 这样的子目录地址，以及 <code>.zip</code> / <code>.tar.gz</code> 压缩包链接。
            打开仓库后会列出其中所有 Skill，可先「预览」SKILL.md，再勾选安装到指定目录。只下载选中的 Skill，不下载整个仓库。
          </li>
          <li>
            <b>更新</b>：从 GitHub 安装的 Skill 会记录来源（<code>.aicockpit-source.json</code>），列表中显示来源仓库，点「更新」重新下载最新版本，旧版本自动备份。
          </li>
          <li>
            联网请求按「自动」规则走默认代理。未登录的 GitHub API 每小时 60 次（一次浏览仓库约用 1～2 次），超出时会提示恢复时间；设置环境变量
            <code>GITHUB_TOKEN</code> 可提高上限。
          </li>
          <li><b>托管</b>：其他程序管理的 Skill（例如 Claude 云端同步到 <code>~/.claude/skills/synced</code> 的），只能查看和共享，不能移除，默认隐藏。</li>
          <li><b>配套工具</b>：有些 Skill 需要配合命令行工具使用（如即梦 CLI），页面顶部会显示其安装版本和登录账号，可直接安装、升级、登录。安装和登录在新窗口中进行。</li>
        </ul>
        <p class="tip">目录对应关系由各工具适配器的 <code>skillDirs()</code> 声明，插件适配器也可以声明自己的 Skill 目录。</p>
      </section>

      <!-- 离线 -->
      <section id="doc-offline">
        <h2>本地安装（离线）</h2>
        <p>适用于内网或访问不了安装源的机器：在联网电脑上准备好安装包，拷贝过来后，在「工具 → 安装 → 本地安装包」里选择文件安装。</p>

        <h3>Claude Code</h3>
        <table>
          <thead><tr><th>安装包</th><th>如何准备</th><th>安装时执行</th></tr></thead>
          <tbody>
            <tr>
              <td><code>claude.exe</code>（推荐）</td>
              <td>在已装好原生版的电脑上拷贝 <code>%USERPROFILE%\.local\bin\claude.exe</code>，约 400 MB。</td>
              <td>复制到本机 <code>%USERPROFILE%\.local\bin\</code>，并把该目录加入<b>用户 PATH</b>，全程不联网。</td>
            </tr>
            <tr>
              <td><code>.tgz</code></td>
              <td>联网电脑执行 <code>npm pack @anthropic-ai/claude-code</code>。</td>
              <td><code>npm install -g &lt;文件&gt;</code>。若该包安装时还需下载平台二进制，离线可能失败，此时请改用 claude.exe。</td>
            </tr>
          </tbody>
        </table>

        <h3>opencode</h3>
        <table>
          <thead><tr><th>方式</th><th>如何准备</th><th>说明</th></tr></thead>
          <tbody>
            <tr>
              <td>指定路径（推荐）</td>
              <td>在已装好 opencode 的电脑上拷贝 <code>%APPDATA%\npm\node_modules\@opencode\cli\bin\opencode.exe</code>，放到任意目录。</td>
              <td>在「安装」标签页的「指定可执行文件路径」里选择它，不需要安装 Node.js。</td>
            </tr>
            <tr>
              <td><code>.tgz</code></td>
              <td><code>npm pack @opencode/cli</code></td>
              <td>主包依赖平台二进制包 <code>@opencode/cli-windows-x64</code>，离线安装大概率失败，不推荐。</td>
            </tr>
          </tbody>
        </table>

        <h3>通用规则</h3>
        <ul>
          <li><code>.tgz</code> → <code>npm install -g</code>；<code>.msi</code> → <code>msiexec /i</code>。具体支持哪些类型由各工具的适配器决定，界面上会列出。</li>
          <li>安装在新窗口中进行，完成后在「安装」标签页点「重新检测」。</li>
          <li>新加入 PATH 的目录只对<b>新开</b>的终端生效。aicockpit-go 会额外检查工具的默认安装位置，所以不重启也能检测到。</li>
        </ul>

        <h3>指定可执行文件路径</h3>
        <p>
          工具已经装在 PATH 以外的位置时，例如免安装版或自定义目录，可在「安装」标签页指定 <code>.exe</code> / <code>.cmd</code> 路径。设置后，检测、启动、更新、登录等操作都改用该路径；点「清除」恢复从 PATH 查找。
        </p>
      </section>

      <!-- Claude -->
      <section id="doc-claude">
        <h2>Claude Code 说明</h2>
        <ul>
          <li>使用第三方模型服务时，<b>不改写</b> <code>~/.claude/settings.json</code>：端点和模型写入运行时 settings 文件，通过 <code>--settings</code> 传入，其优先级高于用户设置；Token 只经进程环境变量传递，不落盘。</li>
          <li>如果你的 <code>settings.json</code> 的 <code>env</code> 里写死了 <code>ANTHROPIC_AUTH_TOKEN</code> / <code>ANTHROPIC_API_KEY</code>，或配置了 <code>apiKeyHelper</code>，会覆盖方案注入的密钥，启动前会提示。</li>
          <li>方案的「小模型」对应 haiku 档；留空则与主模型相同。</li>
          <li>「跳过权限确认」即 <code>--dangerously-skip-permissions</code>，请只在可信目录使用。</li>
        </ul>
      </section>

      <!-- opencode -->
      <section id="doc-opencode">
        <h2>opencode 说明（v2）</h2>
        <ul>
          <li>opencode 没有 <code>--model</code> 参数，也不支持 <code>OPENCODE_CONFIG</code>。方案中的模型会写入全局 <code>~/.config/opencode/opencode.jsonc</code> 的 <code>model</code> 字段：修改时保留注释，写入前自动备份，值没变则不写。</li>
          <li>需要注入代理或密钥时，会自动加 <code>--standalone</code>，改用私有服务。默认的后台服务是独立进程，拿不到这些环境变量。也可在方案里手动勾选。</li>
          <li>会话一律通过 <code>opencode session</code> 命令管理，不直接读写它的数据库。</li>
          <li>模型名可写 <code>model</code>，此时会自动加上模型服务的 provider id；也可以直接写完整的 <code>provider/model</code>。</li>
        </ul>
      </section>

      <!-- Antigravity -->
      <section id="doc-agy">
        <h2>Antigravity 说明</h2>
        <p><b>Antigravity CLI</b>（命令 <code>agy</code>）是 Google 的终端编程工具，取代了 Gemini CLI；另有 <b>Antigravity</b> 桌面应用，作为桌面程序管理（检测、打开、运行安装包）。</p>
        <ul>
          <li>安装位置 <code>%LOCALAPPDATA%\agy\bin\agy.exe</code>；在线安装执行官方脚本，更新用 <code>agy update</code>。离线时可拷贝已安装电脑上的 <code>agy.exe</code> 做本地安装。</li>
          <li>默认使用 Google 账号登录，凭据保存在 Windows 凭据管理器，首次运行会打开浏览器授权；退出登录请在 agy 中执行 <code>/logout</code>。</li>
          <li>
            <b>API Key 模式</b>：添加「Google Gemini API」模型服务并填 Key，方案选择它即可。启动时通过 <code>--settings</code> 临时设置 <code>modelProvider=gemini</code>，只对本次会话生效，不改你的 settings.json；密钥通过 <code>GEMINI_API_KEY</code> 注入，自定义端点通过 <code>GOOGLE_GEMINI_BASE_URL</code> 注入。
          </li>
          <li>模型名使用 slug，例如 <code>gemini-4-neon-high</code>；编辑方案时会列出 <code>agy models</code> 的结果。</li>
          <li>会话通过 <code>agy conversations list</code> / <code>clean</code> 管理，支持恢复（<code>--conversation</code>）和删除。没有标题的会话可能缺少目录信息，无法恢复。</li>
          <li>「跳过权限确认」对应 <code>--dangerously-skip-permissions</code>。</li>
        </ul>
      </section>

      <!-- Z Code -->
      <section id="doc-zcode">
        <h2>Z Code / GLM 说明</h2>
        <p>智谱没有单独发布 npm 形式的 CLI，官方终端工具 <b>Z Code CLI</b> 随 <b>Z Code 桌面版</b>一起安装，位于 <code>&lt;安装目录&gt;\resources\glm\zcode.cjs</code>。</p>
        <ul>
          <li>会自动定位 Z Code：先查默认安装目录，再查开始菜单快捷方式，所以装在其他盘也能找到。也可以在「安装」标签页指定 <code>ZCode.exe</code> 或 <code>zcode.cjs</code>。</li>
          <li>运行方式：优先使用系统 Node.js（20+）；没有 Node 时用 <code>ZCode.exe</code> 内置的运行时（<code>ELECTRON_RUN_AS_NODE=1</code>）。</li>
          <li>模型与账号由 Z Code 自己管理：智谱开放平台、Z.AI、Coding Plan 都在 Z Code 内配置，<b>方案中只能选「官方账号」</b>。「登录」执行 <code>zcode login bigmodel</code>；Z.AI 国际版请在终端执行 <code>zcode login zai</code>。</li>
          <li>国内服务，代理为「自动」时默认<b>直连</b>。</li>
          <li><b>会话为只读</b>：从 <code>~/.zcode/cli/db/db.sqlite</code> 只读查询，可以浏览和恢复（<code>--resume</code>）。Z Code 没有公开的删除接口，删除请在 Z Code 内进行。读取需要 Node.js 22.5+。</li>
          <li>用量：汇总本地数据库中最近 30 天按日期、模型的调用次数与 token 数。</li>
          <li>想在 Claude Code / opencode 中使用 GLM：添加「智谱 GLM Coding Plan」等模型服务，再建对应方案即可。</li>
        </ul>
        <p class="tip">
          <b>Z Code 4.x 的限制</b>：桌面版内置的 CLI 没有附带全屏终端界面（<code>@zcode/tui</code>），在终端里交互使用和恢复会话都不可用，工具详情页会显示这条提示。
          单次提问可以用：在方案的额外参数里加 <code>--prompt "你的问题"</code>，登录也可以正常使用。新版把内置的模型服务配置移到了
          <code>resources\config\provider</code>，驾驶舱会自动通过 <code>ZCODE_BUILTIN_PROVIDER_CONFIG_FILE</code> 环境变量把这个位置告诉 CLI。
        </p>
      </section>

      <!-- 服务 -->
      <section id="doc-service">
        <h2>服务与开机自启</h2>
        <p>
          aicockpit-go 由一个本机后台服务提供网页界面。服务没有窗口，关闭终端不会停止它；在「<RouterLink to="/service">服务</RouterLink>」页可以查看状态、
          开关开机自启、重启、停止和查看日志，也可以用命令行管理。
        </p>
        <ul>
          <li><b>开机自启</b>：<code>npm i -g</code> 安装后默认开启。写入当前用户的启动项（<code>HKCU\…\Run</code>），登录 Windows 后隐藏启动，不需要管理员权限。</li>
          <li><b>安装 / 升级</b>：全局安装后会自动在后台启动服务；升级时会重启旧服务以加载新版本。不想自动开启时，安装前设置环境变量 <code>AICOCKPIT_NO_AUTOSTART=1</code>。</li>
          <li><b>访问令牌</b>：令牌保存在数据目录中，重启服务后不变，已打开的网页刷新即可继续使用。</li>
          <li><b>前台运行</b>：<code>aicockpit-go ui</code> 在当前窗口运行服务，输出直接显示在窗口中，关闭窗口即停止，适合排查问题。</li>
          <li><b>卸载前</b>：npm 卸载时不会执行清理脚本，请先运行 <code>aicockpit-go autostart off</code> 和 <code>aicockpit-go stop</code>。</li>
          <li><b>自更新</b>：「服务」页显示私服上的最新版本，有新版本时一键升级：在新窗口执行 <code>npm install -g</code>，装完服务自动重启，页面自动刷新。</li>
          <li>
            <b>配置迁移</b>：导出方案、模型服务、代理、工作区、npm 源和 Clash 下载源，在另一台电脑导入（按 id 合并，可选覆盖）。
            密钥绑定当前 Windows 用户加密：不设密码则不导出密钥；设密码则用 scrypt + AES-256-GCM 加密后一并导出，导入时输入同一密码。
          </li>
        </ul>
        <p class="tip">服务停止后网页无法再启动它，需要在终端运行 <code>aicockpit-go</code>。</p>
      </section>

      <!-- CLI -->
      <section id="doc-cli">
        <h2>命令行</h2>
        <pre>aicockpit-go                      打开界面（服务未运行时先在后台启动）
aicockpit-go start                在后台启动服务（--port 指定端口，--open 同时打开浏览器）
aicockpit-go stop                 停止服务
aicockpit-go restart              重启服务
aicockpit-go status               查看服务状态与开机自启状态
aicockpit-go autostart on|off     开启 / 关闭开机自启
aicockpit-go ui                   在当前窗口前台运行（关闭窗口即退出，用于调试）
aicockpit-go ui --port 18000      指定端口（默认 17860，被占用时自动换）
aicockpit-go run "方案名"          不开界面，直接在新窗口启动方案
aicockpit-go run "方案名" --cwd D:\proj
aicockpit-go --version</pre>
      </section>

      <!-- 插件 -->
      <section id="doc-plugin">
        <h2>接入新工具（插件）</h2>
        <p>
          每个工具由一个<b>适配器</b>描述，实现 <code>ToolAdapter</code> 接口，定义见源码 <code>src/adapters/types.ts</code>。把 <code>.mjs</code> 文件放到插件目录，在「工具」页点「重新加载插件」即可，主程序不用改。
        </p>
        <p>插件目录：<code class="break-all">{{ store.pluginDir }}</code></p>
        <pre>export default {
  id: 'mytool',                  // 必填，唯一
  name: 'My Tool',               // 必填
  kind: 'cli',
  description: '…',
  protocols: ['openai'],         // 能接入的模型服务协议
  command: 'mytool',             // 主命令名
  async detect() { … },          // 必填：{ installed, version?, path? }
  async buildLaunch(ctx) {       // 必填：返回 { command, args, env }
    // ctx: plan / provider / apiKey / cwd / resumeId / continueLast / proxyUrl
  },
  // 以下可选，缺失时界面自动隐藏对应功能
  installCommand, updateCommand,
  localInstallTypes, localInstall,
  configFiles, sessions, accounts, usage, listModels, checkPlan,
};</pre>
        <p>完整示例见项目中的 <code>examples/example-adapter.mjs</code>。同 id 的插件会覆盖内置适配器。</p>
      </section>

      <!-- 数据 -->
      <section id="doc-data">
        <h2>数据与安全</h2>
        <table>
          <tbody>
            <tr><th>数据目录</th><td><code>%LOCALAPPDATA%\AICockpit\</code></td></tr>
            <tr><th>config.json</th><td>代理、模型服务（Key 为 DPAPI 密文）、方案、工作区、可执行文件路径</td></tr>
            <tr><th>backups\</th><td>原生配置文件的自动备份</td></tr>
            <tr><th>runtime\</th><td>服务端口与访问令牌、Claude 运行时 settings、临时启动脚本（执行后自删）</td></tr>
            <tr><th>adapters\</th><td>用户插件</td></tr>
          </tbody>
        </table>
        <ul>
          <li>服务只监听 <code>127.0.0.1</code>，拒绝非本机 Host 头。</li>
          <li>每次启动生成随机访问令牌，由命令行打开浏览器时带入；直接访问端口无法调用接口。</li>
          <li>密钥只通过环境变量传给工具进程，不写入启动脚本或命令行参数。</li>
        </ul>
      </section>

      <!-- FAQ -->
      <section id="doc-faq">
        <h2>常见问题</h2>
        <dl>
          <dt>页面提示「无效的访问令牌」？</dt>
          <dd>令牌保存在数据目录中，重启服务不会变；删除了数据目录或换了用户时才会失效。在终端运行 <code>aicockpit-go</code>，它会打开带令牌的页面。</dd>
          <dt>新装的命令（如 <code>dreamina-canvas</code>）在工具里找不到？</dt>
          <dd>
            从驾驶舱启动的工具和检测都会实时读取最新的系统 / 用户 PATH，不需要重启驾驶舱。但 opencode 默认把会话交给常驻的后台服务，它仍保留旧 PATH：在<b>新开的</b>终端里执行
            <code>opencode service restart</code> 即可（会中断正在进行的 opencode 会话）。
          </dd>
          <dt>安装完成后仍显示未安装？</dt>
          <dd>点「重新检测」。仍检测不到时，用「指定可执行文件路径」直接指向 exe。</dd>
          <dt>Claude Code 用了方案，却还是走官方账号？</dt>
          <dd>检查 <code>~/.claude/settings.json</code> 的 <code>env</code> 里是否写死了 Token 或 <code>ANTHROPIC_BASE_URL</code>；启动前的检查会提示这类冲突。</dd>
          <dt>opencode 方案的模型没生效？</dt>
          <dd>确认模型名为 <code>provider/model</code> 形式，或模型服务填写了 opencode provider id；可在工具的「配置」标签页查看 <code>opencode.jsonc</code> 的 <code>model</code> 字段。</dd>
          <dt>国内模型服务很慢或连不上？</dt>
          <dd>确认模型服务没有勾选「需要走代理」，方案代理为「自动」或「直连」。</dd>
        </dl>
      </section>
    </article>
  </div>
</template>

<style scoped>
@reference '../style.css';

.doc section {
  @apply mb-10 scroll-mt-20;
}
.doc h2 {
  @apply mb-3 border-b border-line pb-2 text-xl font-semibold text-ink;
}
.doc h3 {
  @apply mt-5 mb-2 font-semibold text-accent;
}
.doc p {
  @apply my-2 leading-relaxed text-ink-2;
}
.doc ul,
.doc ol {
  @apply my-2 space-y-1.5 pl-5 text-ink-2;
}
.doc ul {
  @apply list-disc;
}
.doc ol {
  @apply list-decimal;
}
.doc li::marker {
  @apply text-ink-3;
}
.doc b {
  @apply font-semibold text-ink;
}
.doc a {
  @apply cursor-pointer text-accent hover:underline;
}
.doc code {
  @apply rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[0.85em] text-accent;
}
.doc pre {
  @apply my-3 overflow-x-auto rounded border border-line bg-panel p-4 font-mono text-sm leading-relaxed text-ink-2;
}
.doc kbd {
  @apply rounded border border-line-2 bg-panel-2 px-1.5 font-mono text-[0.85em];
}
.doc table {
  @apply my-3 w-full border-collapse overflow-hidden rounded text-sm;
}
.doc th,
.doc td {
  @apply border border-line px-3 py-2 text-left align-top;
}
.doc th {
  @apply bg-panel-2 font-medium whitespace-nowrap text-ink;
}
.doc td {
  @apply text-ink-2;
}
.doc .tip {
  @apply rounded border border-accent/30 bg-accent/5 px-4 py-3 text-ink-2;
}
.doc dt {
  @apply mt-4 font-semibold text-ink;
}
.doc dd {
  @apply mt-1 text-ink-2;
}
</style>
