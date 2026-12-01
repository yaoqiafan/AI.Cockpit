<script setup lang="ts">
import { Archive, Download, FolderOpen, Gauge, Play, Plug, RefreshCw, RotateCcw, Save, Settings2, ShieldCheck } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ClashBackup, ClashGroup, ClashInstallJob, ClashSettings, ClashSource, ClashStatus, ProxyEntry } from '../../../src/shared/types';
import { attempt, fmtSize, fmtTime, get, post, put, toast } from '../api';

const props = defineProps<{ noProxy: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const status = ref<ClashStatus | null>(null);
const groups = ref<ClashGroup[]>([]);
const settings = ref<ClashSettings | null>(null);
const job = ref<ClashInstallJob | null>(null);
const backups = ref<ClashBackup[]>([]);
const busy = ref('');
const showSettings = ref(false);
const showBackups = ref(false);
let pollTimer: ReturnType<typeof setTimeout> | null = null;

const SOURCES: Array<{ id: ClashSource; label: string }> = [
  { id: 'cos', label: '对象存储' },
  { id: 'mirror', label: 'GitHub 加速镜像' },
  { id: 'github', label: 'GitHub 直连' },
];
const MODES = [
  { id: 'rule', label: '规则' },
  { id: 'global', label: '全局' },
  { id: 'direct', label: '直连' },
];

const apiOk = computed(() => !!status.value?.api?.ok);
/** 需要下发配置：外部控制未开、密钥是默认值，或未允许本服务访问 */
const needApply = computed(() => {
  const c = status.value?.controller;
  return !!status.value?.installed && (!c?.enabled || !c.address || !c.secretSafe || !c.originAllowed);
});
const downloading = computed(() => job.value?.state === 'downloading' || job.value?.state === 'verifying');

async function refresh() {
  busy.value = busy.value || 'status';
  const s = await attempt(() => get<ClashStatus>('/clash/status'));
  if (s) status.value = s;
  if (s?.api?.ok) await loadGroups();
  else groups.value = [];
  if (busy.value === 'status') busy.value = '';
}

async function loadGroups() {
  const g = await attempt(() => get<ClashGroup[]>('/clash/groups'));
  if (g) groups.value = g;
}

async function loadSettings() {
  const r = await attempt(() => get<{ settings: ClashSettings }>('/clash/settings'));
  if (r) settings.value = r.settings;
}

async function saveSettings() {
  const r = await attempt(() => put<ClashSettings>('/clash/settings', settings.value), '下载源已保存');
  if (r) settings.value = r;
}

async function pollJob() {
  const j = await attempt(() => get<ClashInstallJob>('/clash/install'));
  if (!j) return;
  job.value = j;
  if (j.state === 'downloading' || j.state === 'verifying') {
    pollTimer = setTimeout(pollJob, 800);
  } else if (j.state === 'launched') {
    toast('安装包校验通过，已打开安装界面。安装完成后点「重新检测」', 'ok', 8000);
  } else if (j.state === 'error') {
    toast(`下载失败：${j.error}`, 'err', 10_000);
  }
}

async function install() {
  if (settings.value) await attempt(() => put('/clash/settings', settings.value));
  const j = await attempt(() => post<ClashInstallJob>('/clash/install'));
  if (j) {
    job.value = j;
    pollJob();
  }
}

async function start() {
  busy.value = 'start';
  if (await attempt(() => post('/clash/start'), '已启动 Clash Verge')) {
    await new Promise((r) => setTimeout(r, 4000));
    await refresh();
  }
  busy.value = '';
}

async function apply() {
  const ok = confirm(
    '将关闭并重新启动 Clash Verge，写入以下配置：\n' +
      '· 开启外部控制（127.0.0.1:9097）\n' +
      '· 默认密钥 set-your-secret 换成随机密钥\n' +
      '· 允许本服务访问外部控制\n\n' +
      '写入前会自动备份当前配置，可在「配置备份」里恢复。\n' +
      '内核以服务模式运行时代理不中断，否则可能中断几秒。\n\n继续？',
  );
  if (!ok) return;
  busy.value = 'apply';
  const r = await attempt(() => post<{ backup: string | null; changes: string[]; apiOk: boolean }>('/clash/apply'));
  busy.value = '';
  if (r) {
    const what = r.changes.length ? r.changes.join('；') : '配置已是目标状态，仅重启了 Clash Verge';
    toast(r.apiOk ? `已下发：${what}` : `已写入，但外部控制暂未连通：${what}`, r.apiOk ? 'ok' : 'err', 8000);
    await refresh();
  }
}

async function adopt() {
  const p = await attempt(() => post<ProxyEntry>('/clash/adopt'));
  if (p) {
    toast(`已添加并设为默认代理：${p.name} (${p.host}:${p.port})`);
    emit('changed');
    await refresh();
  }
}

async function setMode(mode: string) {
  if (status.value?.api?.mode === mode) return;
  const label = MODES.find((m) => m.id === mode)?.label;
  const ok = confirm(
    `切换为${label}模式？\n\n` +
      '会立即对内核生效并断开现有连接；同时写入 Clash Verge 的设置并重启 Verge，\n' +
      '否则 Verge 界面仍显示旧模式，且刷新订阅时会被改回去。\n' +
      '内核以服务模式运行时代理不中断，否则可能中断几秒。\n\n继续？',
  );
  if (!ok) return;
  busy.value = 'mode';
  const r = await attempt(() => put<{ restarted: boolean }>('/clash/mode', { mode }));
  busy.value = '';
  if (!r) return;
  toast(r.restarted ? `已切换为${label}模式，Clash Verge 已重启` : `已切换为${label}模式`);
  if (r.restarted) await new Promise((res) => setTimeout(res, 4000));
  await refresh();
}

const subUrl = ref('');
const subName = ref('');
const subValid = computed(() => /^https?:\/\/\S+$/.test(subUrl.value.trim()));

async function importSub() {
  const ok = await attempt(() => post('/clash/import', { url: subUrl.value.trim(), name: subName.value.trim() }));
  if (!ok) return;
  toast('已交给 Clash Verge 导入，请在 Verge 中查看结果；导入后在「订阅」里选中它', 'ok', 8000);
  subUrl.value = '';
  subName.value = '';
}

async function select(g: ClashGroup, name: string) {
  if (await attempt(() => put(`/clash/groups/${encodeURIComponent(g.name)}`, { name }), `${g.name} → ${name}`)) await loadGroups();
}

async function testDelay(g: ClashGroup) {
  busy.value = `delay:${g.name}`;
  const r = await attempt(() => post<Record<string, number>>(`/clash/groups/${encodeURIComponent(g.name)}/delay`));
  busy.value = '';
  if (r) await loadGroups();
}

async function loadBackups() {
  const r = await attempt(() => get<ClashBackup[]>('/clash/backups'));
  if (r) backups.value = r;
}

async function toggleBackups() {
  showBackups.value = !showBackups.value;
  if (showBackups.value) await loadBackups();
}

async function backupNow() {
  if (await attempt(() => post('/clash/backups'), '已备份当前配置')) await loadBackups();
}

const RESTORE_TIP = '将关闭 Clash Verge，用备份覆盖当前配置后重新启动。\n恢复前会先自动备份当前配置。\n\n继续？';

async function restore(name?: string) {
  if (!confirm(name ? `恢复备份 ${name}？\n\n${RESTORE_TIP}` : `选择一个 Clash Verge 备份 zip 恢复（可来自其他电脑）。\n\n${RESTORE_TIP}`)) return;
  busy.value = 'restore';
  const r = await attempt(() => post<{ cancelled?: boolean }>('/clash/restore', name ? { name } : { pick: true }));
  busy.value = '';
  if (r && !r.cancelled) {
    toast('已恢复并重新启动 Clash Verge');
    await loadBackups();
    setTimeout(refresh, 4000);
  }
}

function delayClass(ms: number) {
  if (!ms) return 'text-ink-3';
  return ms < 300 ? 'text-ok' : ms < 800 ? 'text-warn' : 'text-bad';
}

onMounted(async () => {
  await Promise.all([refresh(), loadSettings(), pollJob()]);
});
onBeforeUnmount(() => pollTimer && clearTimeout(pollTimer));

defineExpose({ refresh });
</script>

<template>
  <div class="panel p-4" :class="props.noProxy && 'border-warn/50'">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 class="flex items-center gap-2 font-semibold"><Plug class="text-accent" />Clash Verge</h3>
        <div class="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
          <template v-if="!status"><span class="text-ink-3">检测中…</span></template>
          <template v-else-if="!status.installed"><span class="tag border-line text-ink-3">未安装</span></template>
          <template v-else>
            <span class="tag border-ok/40 text-ok">v{{ status.version ?? '?' }}</span>
            <span class="tag" :class="status.running ? 'border-ok/40 text-ok' : 'border-line text-ink-3'">{{ status.running ? '运行中' : '未运行' }}</span>
            <span class="tag" :class="apiOk ? 'border-ok/40 text-ok' : 'border-line text-ink-3'">
              外部控制 {{ apiOk ? `已连通 · ${status.api?.version}` : status.controller.enabled ? '未连通' : '未开启' }}
            </span>
            <span v-if="status.controller.enabled && !status.controller.secretSafe" class="tag border-warn/50 text-warn">密钥为默认值</span>
            <span v-if="status.mixedPort" class="tag border-line text-ink-2">混合端口 {{ status.mixedPort }}</span>
          </template>
        </div>
      </div>
      <div class="flex flex-wrap justify-end gap-1.5">
        <button class="btn btn-sm" :disabled="!!busy" @click="refresh"><RefreshCw :class="busy === 'status' && 'animate-spin'" />重新检测</button>
        <button class="btn btn-sm" @click="showSettings = !showSettings"><Settings2 />下载源</button>
        <button v-if="status?.installed" class="btn btn-sm" @click="toggleBackups"><Archive />配置备份</button>
      </div>
    </div>

    <!-- 未安装 -->
    <div v-if="status && !status.installed" class="mt-3 rounded border border-line bg-base p-3 text-sm">
      <p class="text-ink-2">
        未检测到 Clash Verge。可下载 Clash Verge Rev v{{ status.bundledVersion }}，下载后校验官方 SHA-256，再打开正常的安装界面。
      </p>
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <button class="btn-primary btn-sm" :disabled="downloading" @click="install"><Download />{{ downloading ? '下载中…' : '下载并安装' }}</button>
        <span class="text-ink-3">来源：{{ SOURCES.find((s) => s.id === settings?.source)?.label }}</span>
      </div>
    </div>

    <!-- 下载进度 -->
    <div v-if="job && job.state !== 'idle'" class="mt-3 text-sm">
      <template v-if="downloading">
        <div class="mb-1 flex justify-between text-ink-2">
          <span>{{ job.state === 'verifying' ? '校验 SHA-256…' : '下载中' }}</span>
          <span class="font-mono">{{ fmtSize(job.received) }}{{ job.total ? ` / ${fmtSize(job.total)}` : '' }}</span>
        </div>
        <div class="h-1.5 overflow-hidden rounded bg-panel-2">
          <div class="h-full bg-accent transition-all" :style="{ width: job.total ? `${Math.min(100, (job.received / job.total) * 100)}%` : '30%' }" />
        </div>
      </template>
      <div v-else-if="job.state === 'error'" class="text-bad">下载失败：{{ job.error }}（可换下载源重试）</div>
      <div v-else-if="job.state === 'launched'" class="text-ok">已打开安装界面，安装完成后点「重新检测」。</div>
    </div>

    <!-- 已安装：操作 -->
    <div v-if="status?.installed" class="mt-3 flex flex-wrap gap-2">
      <button v-if="!status.running" class="btn btn-sm" :disabled="!!busy" @click="start"><Play />{{ busy === 'start' ? '启动中…' : '启动 Clash Verge' }}</button>
      <button v-if="needApply" class="btn-primary btn-sm" :disabled="!!busy" @click="apply">
        <ShieldCheck />{{ busy === 'apply' ? '下发中（约半分钟）…' : '下发配置：开启外部控制' }}
      </button>
      <button v-if="status.mixedPort && !status.proxyId" class="btn-primary btn-sm" @click="adopt"><Plug />添加为代理并设为默认</button>
      <span v-else-if="status.proxyId" class="self-center text-sm text-ink-3">已在代理列表中（127.0.0.1:{{ status.mixedPort }}）</span>
    </div>
    <p v-if="status?.installed && !status.initialized" class="mt-2 text-sm text-ink-3">Clash Verge 还没生成配置目录，下发配置时会先自动启动一次。</p>
    <p v-if="status?.api && !status.api.ok" class="mt-2 text-sm text-bad">{{ status.api.error }}</p>

    <!-- 外部控制：模式与策略组 -->
    <div v-if="apiOk" class="mt-4">
      <div class="mb-2 flex items-center gap-2 text-sm">
        <span class="text-ink-2">模式</span>
        <div class="flex overflow-hidden rounded border border-line">
          <button
            v-for="m in MODES"
            :key="m.id"
            class="px-3 py-1"
            :class="status?.api?.mode === m.id ? 'bg-accent/20 text-accent' : 'text-ink-2 hover:bg-panel-2'"
            :disabled="!!busy"
            @click="setMode(m.id)"
          >
            {{ m.label }}
          </button>
        </div>
        <span class="text-ink-3">{{ busy === 'mode' ? '切换中，正在重启 Clash Verge…' : '（切换会同步到 Verge 并重启它）' }}</span>
      </div>
      <div class="grid gap-2 md:grid-cols-2">
        <div v-for="g in groups" :key="g.name" class="rounded border border-line bg-base p-2.5 text-sm">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0 truncate font-medium">{{ g.name }} <span class="text-ink-3">· {{ g.type }}</span></div>
            <button class="btn btn-sm shrink-0" :disabled="busy === `delay:${g.name}`" @click="testDelay(g)">
              <Gauge :class="busy === `delay:${g.name}` && 'animate-pulse'" />测延迟
            </button>
          </div>
          <select v-if="g.type === 'Selector'" class="input mt-1.5 font-mono text-[0.8125rem]" :value="g.now" @change="select(g, ($event.target as HTMLSelectElement).value)">
            <option v-for="n in g.all" :key="n" :value="n">{{ n }}{{ g.delays[n] ? `  ${g.delays[n]} ms` : '' }}</option>
          </select>
          <div v-else class="mt-1.5 font-mono text-[0.8125rem] text-ink-2">当前：{{ g.now }}（自动选择）</div>
          <div v-if="g.now" class="mt-1 font-mono text-xs" :class="delayClass(g.delays[g.now] ?? 0)">
            {{ g.delays[g.now] ? `${g.delays[g.now]} ms` : '未测速 / 超时' }}
          </div>
        </div>
      </div>
    </div>

    <!-- 导入订阅 -->
    <div v-if="status?.installed" class="mt-4 rounded border border-line bg-base p-3 text-sm">
      <div class="mb-2 font-medium">导入订阅（交给 Clash Verge 自己下载保存，订阅链接不经过本服务存储）</div>
      <div class="flex flex-wrap gap-2">
        <input v-model="subUrl" class="input min-w-64 flex-1 font-mono" placeholder="https://… 订阅链接" />
        <input v-model="subName" class="input w-40" placeholder="名称（可空）" />
        <button class="btn btn-sm" :disabled="!subValid" @click="importSub"><Download />导入</button>
      </div>
    </div>

    <!-- 下载源设置 -->
    <div v-if="showSettings && settings" class="mt-4 rounded border border-line bg-base p-3 text-sm">
      <div class="mb-2 font-medium">安装包下载源（直连下载，下载后都会校验官方 SHA-256）</div>
      <div class="flex flex-wrap gap-3">
        <label v-for="s in SOURCES" :key="s.id" class="flex items-center gap-1.5">
          <input v-model="settings.source" type="radio" :value="s.id" class="accent-accent" />{{ s.label }}
        </label>
      </div>
      <label class="label mt-3">对象存储地址</label>
      <input v-model="settings.cosUrl" class="input font-mono" />
      <label class="label mt-3">GitHub 加速镜像前缀（失效时可换，如 https://gh-proxy.com/）</label>
      <input v-model="settings.mirrorPrefix" class="input font-mono" />
      <div class="mt-3 flex flex-wrap gap-2">
        <button class="btn btn-sm" @click="saveSettings"><Save />保存</button>
        <button v-if="status?.installed" class="btn btn-sm" :disabled="downloading" @click="install"><Download />重新下载安装 v{{ status.bundledVersion }}</button>
      </div>
    </div>

    <!-- 配置备份 -->
    <div v-if="showBackups" class="mt-4 rounded border border-line bg-base p-3 text-sm">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span class="font-medium">配置备份（与 Verge「本地备份」格式相同，含订阅链接，请勿外传）</span>
        <div class="flex gap-1.5">
          <button class="btn btn-sm" @click="backupNow"><Archive />立即备份</button>
          <button class="btn btn-sm" :disabled="!!busy" @click="restore()"><RotateCcw />从文件恢复…</button>
          <button class="btn btn-sm" @click="post('/clash/backups/open')"><FolderOpen />打开文件夹</button>
        </div>
      </div>
      <div v-if="!backups.length" class="text-ink-3">暂无备份</div>
      <div v-for="b in backups" :key="b.name" class="flex items-center justify-between gap-2 border-t border-line py-1.5 first:border-t-0">
        <span class="font-mono text-[0.8125rem]">{{ b.name }}</span>
        <span class="flex items-center gap-2 text-ink-3">
          {{ fmtTime(b.time) }} · {{ fmtSize(b.size) }}
          <button class="btn btn-sm" :disabled="!!busy" @click="restore(b.name)"><RotateCcw />恢复</button>
        </span>
      </div>
    </div>
  </div>
</template>
