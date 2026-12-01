<script setup lang="ts">
import { FileCode, KeyRound, Archive, ArrowUpCircle, BarChart3, Braces, Download, Eraser, ExternalLink, FolderOpen, HardDrive, History, LogIn, Package, RefreshCw, RotateCcw, Save, Terminal, Undo2, X } from 'lucide-vue-next';
import { computed, ref, watch, type Component } from 'vue';
import { useRoute } from 'vue-router';
import type { AccountInfo, ConfigFileInfo } from '../../../src/shared/types';
import { attempt, confirmUpdate, get, post, put, toast } from '../api';
import Modal from '../components/Modal.vue';
import StatusDot from '../components/StatusDot.vue';
import ToolBadge from '../components/ToolBadge.vue';
import { refreshLatest, refreshTools, store, updateState } from '../store';

const route = useRoute();
const id = computed(() => String(route.params.id));
const tool = computed(() => store.tools.find((t) => t.id === id.value));

type Tab = 'install' | 'config' | 'accounts' | 'usage';
const tabs = computed(() => {
  const c = tool.value?.capabilities;
  const all: Array<{ id: Tab; label: string; icon: Component; on?: boolean }> = [
    { id: 'install', label: '安装', icon: Package, on: true },
    { id: 'config', label: '配置', icon: FileCode, on: c?.config },
    { id: 'accounts', label: '账号', icon: KeyRound, on: c?.accounts },
    { id: 'usage', label: '用量', icon: BarChart3, on: c?.usage },
  ];
  return all.filter((t) => t.on);
});
const tab = ref<Tab>(route.query.tab === 'install' || tool.value?.detect?.installed === false ? 'install' : 'config');

// ================= 安装 =================
const installerPath = ref('');
const exePath = ref(tool.value?.exeOverride ?? '');
const busy = ref('');

async function redetect() {
  busy.value = 'detect';
  await attempt(() => refreshTools(true));
  busy.value = '';
  refreshLatest();
}

async function onlineAction(a: 'install' | 'update') {
  if (a === 'update' && !confirmUpdate(tool.value?.name ?? id.value, tool.value?.detect?.version, store.latest[id.value]?.latest)) return;
  await attempt(() => post(`/tools/${id.value}/${a}`), `已在新窗口${a === 'install' ? '安装' : '更新'}，完成后点「重新检测」`);
}

async function pickInstaller() {
  busy.value = 'pick-installer';
  const r = await attempt(() => post<{ path: string | null }>(`/tools/${id.value}/pick-installer`));
  busy.value = '';
  if (r?.path) installerPath.value = r.path;
}

async function localInstall() {
  const r = await attempt(() => post<{ command: string }>(`/tools/${id.value}/local-install`, { file: installerPath.value.trim() }));
  if (r) toast(`已在新窗口执行：${r.command}；完成后点「重新检测」`, 'ok', 6000);
}

async function pickExe() {
  busy.value = 'pick-exe';
  const r = await attempt(() => post<{ path: string | null }>(`/tools/${id.value}/pick-exe`));
  busy.value = '';
  if (r?.path) exePath.value = r.path;
}

async function saveExe(clear = false) {
  if (clear) exePath.value = '';
  const r = await attempt(() => put<{ detect: { installed: boolean; version?: string } }>(`/tools/${id.value}/override`, { exePath: exePath.value }));
  if (!r) return;
  await refreshTools(true);
  toast(clear ? '已清除，恢复从 PATH 查找' : r.detect.installed ? `已保存，检测到 ${r.detect.version ?? '可执行文件'}` : '已保存，但未能检测到版本', r.detect.installed || clear ? 'ok' : 'err');
}

// ================= 配置 =================
interface BackupInfo {
  name: string;
  time: number;
  size: number;
}
const files = ref<ConfigFileInfo[]>([]);
const fileId = ref('');
const content = ref('');
const original = ref('');
const fileExists = ref(true);
const backups = ref<BackupInfo[]>([]);
const preview = ref<{ name: string; content: string } | null>(null);
const dirty = computed(() => content.value !== original.value);
const curFile = computed(() => files.value.find((f) => f.id === fileId.value));

async function loadFiles() {
  files.value = (await attempt(() => get<ConfigFileInfo[]>(`/tools/${id.value}/configs`))) ?? [];
  if (!files.value.some((f) => f.id === fileId.value)) fileId.value = files.value[0]?.id ?? '';
  await loadFile();
}

async function loadFile() {
  if (!fileId.value) return;
  const r = await attempt(() => get<{ content: string; exists: boolean }>(`/tools/${id.value}/configs/${fileId.value}`));
  if (!r) return;
  content.value = original.value = r.content;
  fileExists.value = r.exists;
  backups.value = (await attempt(() => get<BackupInfo[]>(`/tools/${id.value}/configs/${fileId.value}/backups`))) ?? [];
}

function formatJson() {
  if (curFile.value?.format !== 'json') return;
  try {
    content.value = JSON.stringify(JSON.parse(content.value), null, 2) + '\n';
  } catch (e) {
    toast('JSON 格式错误: ' + (e as Error).message, 'err');
  }
}

async function saveFile() {
  const r = await attempt(() => put<{ backup: string | null }>(`/tools/${id.value}/configs/${fileId.value}`, { content: content.value }));
  if (r) {
    toast(r.backup ? `已保存（原文件备份为 ${r.backup}）` : '已保存');
    await loadFile();
  }
}

async function viewBackup(b: BackupInfo) {
  const r = await attempt(() => get<{ content: string }>(`/tools/${id.value}/configs/${fileId.value}/backups/${b.name}`));
  if (r) preview.value = { name: b.name, content: r.content };
}

async function restore(name: string) {
  if (!confirm(`用备份 ${name} 覆盖当前文件？（当前内容会先自动备份）`)) return;
  if (await attempt(() => post(`/tools/${id.value}/configs/${fileId.value}/backups/${name}/restore`), '已还原')) {
    preview.value = null;
    await loadFile();
  }
}

// ================= 账号 / 用量 =================
const accounts = ref<AccountInfo[]>([]);
const usage = ref('');
const loadingUsage = ref(false);

async function loadAccounts() {
  accounts.value = (await attempt(() => get<AccountInfo[]>(`/tools/${id.value}/accounts`))) ?? [];
}

async function login() {
  await attempt(() => post(`/tools/${id.value}/login`), '已在新窗口打开登录流程，完成后点「刷新」');
}

async function loadUsage() {
  loadingUsage.value = true;
  usage.value = (await attempt(() => get<{ text: string }>(`/tools/${id.value}/usage`)))?.text ?? '';
  loadingUsage.value = false;
}

// ================= 切换 =================
const loaded = new Set<string>();

watch(
  [id, tab],
  async () => {
    if (!store.toolsDetected) refreshTools(true).catch(() => {});
    if (!tabs.value.some((t) => t.id === tab.value) && tabs.value.length) tab.value = tabs.value[0].id;
    const key = `${id.value}:${tab.value}`;
    if (loaded.has(key)) return;
    loaded.add(key);
    if (tab.value === 'config') await loadFiles();
    if (tab.value === 'accounts') await loadAccounts();
    if (tab.value === 'install') refreshLatest();
  },
  { immediate: true },
);

watch(id, () => {
  loaded.clear();
  exePath.value = tool.value?.exeOverride ?? '';
  installerPath.value = '';
  usage.value = '';
});
</script>

<template>
  <div v-if="!tool" class="text-ink-3">未知工具：{{ id }}</div>
  <div v-else class="space-y-5">
    <div class="panel flex flex-wrap items-center gap-4 p-5">
      <ToolBadge :id="tool.id" :name="tool.name" size="lg" />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 text-xl font-semibold">{{ tool.name }}<StatusDot :state="!tool.detect ? 'idle' : tool.detect.installed ? 'ok' : 'bad'" /></div>
        <div class="text-sm text-ink-2">{{ tool.description }}</div>
        <div class="mt-1 font-mono text-[0.8125rem] text-ink-3">
          {{ tool.detect?.installed ? `${tool.detect.version ?? ''} · ${tool.detect.path ?? ''}` : tool.detect ? '未安装' : '检测中…' }}
        </div>
      </div>
      <RouterLink v-if="tool.capabilities.sessions" :to="`/sessions?tool=${tool.id}`" class="btn btn-sm"><History />会话历史</RouterLink>
      <a v-if="tool.homepage" :href="tool.homepage" target="_blank" rel="noreferrer" class="btn btn-sm"><ExternalLink />官网</a>
    </div>

    <div class="flex gap-1 border-b border-line">
      <button
        v-for="t in tabs"
        :key="t.id"
        class="-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-[0.9375rem] transition-colors"
        :class="tab === t.id ? 'border-accent text-accent' : 'border-transparent text-ink-2 hover:text-ink'"
        @click="tab = t.id"
      >
        <component :is="t.icon" />{{ t.label }}
      </button>
    </div>

    <!-- 安装 -->
    <section v-if="tab === 'install'" class="space-y-4">
      <div class="panel flex flex-wrap items-center gap-3 p-4">
        <StatusDot :state="!tool.detect ? 'idle' : tool.detect.installed ? 'ok' : 'bad'" />
        <div class="min-w-0 flex-1">
          <div class="font-medium">{{ !tool.detect ? '检测中…' : tool.detect.installed ? `已安装 ${tool.detect.version ?? ''}` : '未安装' }}</div>
          <div v-if="tool.detect?.path" class="truncate font-mono text-[0.8125rem] text-ink-3">{{ tool.detect.path }}</div>
          <div v-if="tool.detect?.error" class="text-sm text-bad">{{ tool.detect.error }}</div>
        </div>
        <button class="btn" :disabled="busy === 'detect'" @click="redetect"><RefreshCw :class="busy === 'detect' && 'animate-spin'" />{{ busy === 'detect' ? '检测中…' : '重新检测' }}</button>
      </div>

      <div class="panel p-4">
        <h3 class="flex items-center gap-2 font-semibold"><Download class="text-accent" />在线安装 / 更新</h3>
        <p class="mt-1 text-sm text-ink-2">在新窗口中执行官方安装或更新命令，使用默认代理。</p>
        <p v-if="tool.detect?.installed && store.latest[tool.id]" class="mt-1 text-sm">
          <span v-if="updateState(tool.id) === 'newer'" class="text-accent">有新版本 {{ store.latest[tool.id].latest }}（当前 {{ tool.detect.version }}）</span>
          <span v-else-if="updateState(tool.id) === 'latest'" class="text-ok">已是最新版本 {{ store.latest[tool.id].latest }}</span>
          <span v-else class="text-ink-3">无法获取最新版本：{{ store.latest[tool.id].error }}</span>
          <button class="btn-ghost btn-sm ml-1" @click="refreshLatest(true)"><RefreshCw />检查更新</button>
        </p>
        <div class="mt-3 flex gap-2">
          <button v-if="tool.capabilities.install" class="btn-primary" @click="onlineAction('install')"><Download />在线安装</button>
          <button
            v-if="tool.capabilities.update"
            :class="updateState(tool.id) === 'newer' ? 'btn-primary' : 'btn'"
            :disabled="!tool.detect?.installed"
            @click="onlineAction('update')"
          >
            <ArrowUpCircle />{{ updateState(tool.id) === 'latest' ? '重新执行更新' : '更新' }}
          </button>
        </div>
      </div>

      <div v-if="tool.capabilities.localInstall" class="panel p-4">
        <h3 class="flex items-center gap-2 font-semibold"><Package class="text-accent" />本地安装包（离线）</h3>
        <p class="mt-1 text-sm text-ink-2">
          支持：<span class="font-mono text-accent">{{ tool.localInstallTypes.join('  ') }}</span>。
          适用于内网或无法访问安装源的机器，安装包可在联网电脑上准备好后拷贝过来，具体做法见「使用文档 → 本地安装」。
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <input v-model="installerPath" class="input min-w-64 flex-1 font-mono" placeholder="安装包完整路径" />
          <button class="btn" :disabled="busy === 'pick-installer'" @click="pickInstaller"><FolderOpen />{{ busy === 'pick-installer' ? '请在弹窗中选择…' : '浏览…' }}</button>
          <button class="btn-primary" :disabled="!installerPath.trim()" @click="localInstall"><HardDrive />安装</button>
        </div>
      </div>

      <div class="panel p-4">
        <h3 class="flex items-center gap-2 font-semibold"><Terminal class="text-accent" />指定可执行文件路径</h3>
        <p class="mt-1 text-sm text-ink-2">
          工具不在 PATH 中时（免安装版、自定义目录）使用。设置后，检测、启动、更新、登录等操作都改用该路径；留空则按命令名
          <code class="font-mono text-accent">{{ tool.command ?? tool.id }}</code> 从 PATH 中查找。
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <input v-model="exePath" class="input min-w-64 flex-1 font-mono" placeholder="例如 D:\tools\opencode\opencode.exe" />
          <button class="btn" :disabled="busy === 'pick-exe'" @click="pickExe"><FolderOpen />{{ busy === 'pick-exe' ? '请在弹窗中选择…' : '浏览…' }}</button>
          <button class="btn-primary" :disabled="(exePath.trim() || '') === (tool.exeOverride ?? '')" @click="saveExe()"><Save />保存</button>
          <button v-if="tool.exeOverride" class="btn-danger" @click="saveExe(true)"><Eraser />清除</button>
        </div>
        <div v-if="tool.exeOverride" class="mt-2 text-sm text-warn">当前使用自定义路径：<span class="font-mono">{{ tool.exeOverride }}</span></div>
      </div>
    </section>

    <!-- 配置 -->
    <section v-if="tab === 'config'" class="grid gap-4 lg:grid-cols-[1fr_260px]">
      <div class="min-w-0">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <select v-model="fileId" class="input w-auto" @change="loadFile">
            <option v-for="f in files" :key="f.id" :value="f.id">{{ f.label }}</option>
          </select>
          <span class="tag border-line-2 text-ink-3">{{ curFile?.format }}</span>
          <span v-if="!fileExists" class="tag border-warn/40 text-warn">文件不存在，保存后创建</span>
          <span v-if="dirty" class="tag border-accent/40 text-accent">未保存</span>
        </div>
        <div class="mb-2 font-mono text-[0.8125rem] break-all text-ink-3">{{ curFile?.path }}</div>
        <textarea
          v-model="content"
          spellcheck="false"
          class="input h-[55vh] min-h-72 resize-y font-mono text-sm leading-relaxed"
          @keydown.ctrl.s.prevent="saveFile"
        />
        <div class="mt-2 flex flex-wrap gap-2">
          <button class="btn-primary" :disabled="!dirty" @click="saveFile"><Save />保存（Ctrl+S）</button>
          <button class="btn" :disabled="!dirty" @click="content = original"><Undo2 />撤销修改</button>
          <button v-if="curFile?.format === 'json'" class="btn" @click="formatJson"><Braces />格式化</button>
        </div>
        <p class="mt-2 text-sm text-ink-3">保存前会校验格式，并把原文件自动备份（每个文件保留最近 30 份）。</p>
      </div>
      <aside>
        <h3 class="sec-title mb-2"><Archive />备份</h3>
        <div v-if="!backups.length" class="text-sm text-ink-3">暂无备份</div>
        <div class="max-h-[60vh] space-y-1 overflow-y-auto">
          <div v-for="b in backups" :key="b.name" class="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-panel-2">
            <button class="min-w-0 flex-1 truncate text-left font-mono text-[0.8125rem] text-ink-2 hover:text-accent" :title="b.name" @click="viewBackup(b)">
              {{ b.name }}
            </button>
          </div>
        </div>
      </aside>
    </section>

    <!-- 账号 -->
    <section v-if="tab === 'accounts'" class="space-y-3">
      <div class="panel divide-y divide-line">
        <div v-for="(a, i) in accounts" :key="i" class="flex items-center gap-3 px-4 py-3">
          <StatusDot :state="a.state === 'ok' ? 'ok' : a.state === 'none' ? 'bad' : 'idle'" />
          <div class="font-medium">{{ a.label }}</div>
          <div class="text-sm text-ink-3">{{ a.detail }}</div>
        </div>
      </div>
      <div class="flex gap-2">
        <button class="btn-primary" @click="login"><LogIn />登录 / 添加账号</button>
        <button class="btn" @click="loadAccounts"><RefreshCw />刷新</button>
      </div>
      <p class="text-sm text-ink-3">登录在新的终端窗口中进行，由工具自身完成，aicockpit-go 不接触你的账号密码。</p>
    </section>

    <!-- 用量 -->
    <section v-if="tab === 'usage'" class="space-y-3">
      <button class="btn-primary" :disabled="loadingUsage" @click="loadUsage"><BarChart3 :class="loadingUsage && 'animate-pulse'" />{{ loadingUsage ? '统计中…（首次可能较慢）' : '获取用量统计' }}</button>
      <pre v-if="usage" class="panel overflow-x-auto p-4 font-mono text-sm leading-snug text-ink-2">{{ usage }}</pre>
    </section>

    <Modal v-if="preview" :title="`备份 ${preview.name}`" wide @close="preview = null">
      <pre class="max-h-[55vh] overflow-auto rounded border border-line bg-base p-3 font-mono text-sm text-ink-2">{{ preview.content }}</pre>
      <template #footer>
        <button class="btn" @click="preview = null"><X />关闭</button>
        <button class="btn-primary" @click="restore(preview.name)"><RotateCcw />还原此备份</button>
      </template>
    </Modal>

  </div>
</template>
