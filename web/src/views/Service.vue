<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Activity, AlertTriangle, ArrowRightLeft, ArrowUpCircle, Clock, Cpu, Download, FileText, Power, PowerOff, RefreshCw, RotateCw, Terminal, Upload, Zap } from 'lucide-vue-next';
import type { MigrationBundle } from '../../../src/shared/types';
import { attempt, get, post, put, toast } from '../api';
import { refreshAll } from '../store';
import Modal from '../components/Modal.vue';
import StatusDot from '../components/StatusDot.vue';

interface ServerState {
  pid: number;
  port?: number;
  version: string;
  startedAt?: number;
  uptimeSec: number;
  mode: 'foreground' | 'background';
  node: string;
  nodeVersion: string;
  cli: string;
  appDir: string;
  logFile: string;
  memoryMB: number;
  autostart: { supported: boolean; enabled: boolean; stale?: boolean; command?: string };
}

const s = ref<ServerState | null>(null);
/** running：正常；restarting：等待新进程；stopped：已停止 / 无法连接 */
const phase = ref<'running' | 'restarting' | 'stopped'>('running');
const log = ref('');
const logOpen = ref(false);
const confirmStop = ref(false);
const busy = ref(false);
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;

async function load() {
  try {
    s.value = await get<ServerState>('/server');
    phase.value = 'running';
  } catch (e) {
    if (phase.value !== 'restarting') phase.value = 'stopped';
    throw e;
  }
}

async function loadLog() {
  const r = await attempt(() => get<{ text: string }>('/server/log?lines=300'));
  if (r) log.value = r.text || '（暂无日志：前台运行时输出在控制台窗口中）';
}

async function toggleAutostart() {
  if (!s.value) return;
  const enabled = !s.value.autostart.enabled;
  busy.value = true;
  const r = await attempt(() => put<ServerState['autostart']>('/server/autostart', { enabled }), enabled ? '已开启开机自启' : '已关闭开机自启');
  if (r) s.value.autostart = r;
  busy.value = false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function restart() {
  busy.value = true;
  const ok = await attempt(() => post('/server/restart'));
  if (!ok) {
    busy.value = false;
    return;
  }
  phase.value = 'restarting';
  const oldPid = s.value?.pid;
  // 新进程沿用相同端口和 token：轮询到新 PID 后刷新页面
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const cur = await get<ServerState>('/server');
      if (cur.pid !== oldPid) {
        toast('服务已重启');
        location.reload();
        return;
      }
    } catch {
      /* 旧进程已退出、新进程尚未就绪 */
    }
  }
  busy.value = false;
  phase.value = 'stopped';
  toast('等待服务重启超时，请在终端运行 aicockpit-go status 查看', 'err', 8000);
}

async function stop() {
  confirmStop.value = false;
  busy.value = true;
  if (await attempt(() => post('/server/stop'))) phase.value = 'stopped';
  busy.value = false;
}

function fmtDuration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = sec % 60;
  if (d) return `${d} 天 ${h} 小时`;
  if (h) return `${h} 小时 ${m} 分`;
  return `${m} 分 ${ss} 秒`;
}

const uptime = computed(() => (s.value?.startedAt ? Math.max(0, Math.floor((now.value - s.value.startedAt) / 1000)) : (s.value?.uptimeSec ?? 0)));

const facts = computed(() => {
  const v = s.value;
  if (!v) return [];
  return [
    { icon: Activity, label: '地址', value: v.port ? `http://127.0.0.1:${v.port}/` : location.origin + '/' },
    { icon: Cpu, label: '进程', value: `PID ${v.pid} · 内存 ${v.memoryMB} MB` },
    { icon: Zap, label: '版本', value: `v${v.version} · Node ${v.nodeVersion}` },
    { icon: Clock, label: '启动时间', value: v.startedAt ? new Date(v.startedAt).toLocaleString() : '-' },
  ];
});

// ---------------- 配置迁移 ----------------
const exportPw = ref('');
const importPw = ref('');
const overwrite = ref(false);
const bundle = ref<MigrationBundle | null>(null);

async function doExport() {
  const b = await attempt(() => post<MigrationBundle>('/migrate/export', { password: exportPw.value || undefined }));
  if (!b) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }));
  a.download = `aicockpit-config-${b.exportedAt.slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(b.withKeys ? '已导出（密钥已用密码加密）' : '已导出（不含密钥）');
  exportPw.value = '';
}

async function pickBundle(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  bundle.value = null;
  if (!f) return;
  try {
    const b = JSON.parse(await f.text()) as MigrationBundle;
    if (b.format !== 'aicockpit-go/config-bundle') throw new Error();
    bundle.value = b;
  } catch {
    toast('不是 aicockpit-go 的配置迁移文件', 'err');
  }
}

async function doImport() {
  const r = await attempt(() =>
    post<{ added: Record<string, number>; replaced: Record<string, number>; skipped: Record<string, number>; keysImported: number }>('/migrate/import', {
      bundle: bundle.value,
      password: importPw.value || undefined,
      overwrite: overwrite.value,
    }),
  );
  if (!r) return;
  const fmt = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join('、') || '无';
  toast(`导入完成：新增 ${fmt(r.added)}；覆盖 ${fmt(r.replaced)}；跳过 ${fmt(r.skipped)}；密钥 ${r.keysImported} 个`, 'ok', 10_000);
  bundle.value = null;
  importPw.value = '';
  await refreshAll();
}

// ---------------- 自更新 ----------------
interface SelfUpdate {
  current: string;
  latest?: string;
  error?: string;
  registry: string;
  updateAvailable: boolean;
  globalInstall: boolean;
}
const upd = ref<SelfUpdate | null>(null);
const checking = ref(false);
const updating = ref(false);

async function checkUpdate(force = false) {
  checking.value = true;
  const r = await attempt(() => get<SelfUpdate>(`/server/latest${force ? '?force=1' : ''}`));
  if (r) upd.value = r;
  checking.value = false;
}

async function selfUpdate() {
  const u = upd.value;
  if (!u?.latest) return;
  if (!confirm(`升级 aicockpit-go：v${u.current} → v${u.latest}？\n\n将在新窗口执行 npm install -g（源 ${u.registry}），安装完成后服务自动重启，页面随后自动刷新。`)) return;
  if (!(await attempt(() => post('/server/update', { version: u.latest })))) return;
  updating.value = true;
  // 等待新版本的服务起来（npm 安装可能要几分钟）
  for (let i = 0; i < 200; i++) {
    await sleep(3000);
    try {
      const cur = await get<ServerState>('/server');
      if (cur.version !== u.current) {
        toast(`已升级到 v${cur.version}`);
        location.reload();
        return;
      }
    } catch {
      /* 重启中 */
    }
  }
  updating.value = false;
  toast('等待升级超时，请查看升级窗口的输出', 'err', 8000);
}

onMounted(() => {
  void load().catch(() => {});
  void checkUpdate();
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div class="space-y-6">
    <!-- 状态 -->
    <section class="panel p-5">
      <div class="flex flex-wrap items-center gap-4">
        <div class="icon-tile" :class="phase === 'running' ? 'text-ok' : phase === 'restarting' ? 'text-warn' : 'text-bad'">
          <Power />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 text-xl font-semibold">
            <StatusDot :state="phase === 'running' ? 'ok' : phase === 'restarting' ? 'warn' : 'bad'" />
            {{ phase === 'running' ? '运行中' : phase === 'restarting' ? '正在重启…' : '已停止' }}
          </div>
          <div v-if="s && phase === 'running'" class="mt-1 text-ink-3">
            {{ s.mode === 'background' ? '后台运行（无窗口，关闭终端不影响）' : '前台运行（关闭控制台窗口会停止服务）' }} · 已运行
            {{ fmtDuration(uptime) }}
          </div>
        </div>
        <div v-if="phase === 'running'" class="flex gap-2">
          <button class="btn" :disabled="busy" @click="restart"><RotateCw :class="busy && 'animate-spin'" />重启</button>
          <button class="btn-danger" :disabled="busy" @click="confirmStop = true"><PowerOff />停止</button>
        </div>
      </div>

      <div v-if="s && phase === 'running' && s.mode === 'foreground'" class="mt-4 flex gap-2 rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm text-ink-2">
        <AlertTriangle class="mt-0.5 shrink-0 text-warn" />
        <span>当前服务运行在控制台窗口中。点击「重启」会改为后台运行；以后也可以用 <code class="font-mono text-accent">aicockpit-go start</code> 直接后台启动。</span>
      </div>

      <div v-if="phase === 'stopped'" class="mt-4 rounded-lg border border-line-2 bg-panel-2/50 p-4 text-ink-2">
        服务已停止，网页的其他功能暂时不可用。重新启动：
        <ul class="mt-2 list-disc space-y-1 pl-5">
          <li>在终端运行 <code class="font-mono text-accent">aicockpit-go</code>（后台启动并打开浏览器）或 <code class="font-mono text-accent">aicockpit-go start</code></li>
          <li>已开启开机自启时，下次登录 Windows 会自动启动</li>
        </ul>
        <button class="btn btn-sm mt-3" @click="load().catch(() => toast('仍无法连接服务', 'err'))"><RefreshCw />重新检测</button>
      </div>

      <dl v-if="s && phase === 'running'" class="mt-5 grid gap-3 sm:grid-cols-2">
        <div v-for="f in facts" :key="f.label" class="flex items-center gap-3 rounded-lg border border-line bg-panel-2/40 px-3 py-2.5">
          <component :is="f.icon" class="shrink-0 text-ink-3" />
          <dt class="w-16 shrink-0 text-sm text-ink-3">{{ f.label }}</dt>
          <dd class="min-w-0 truncate font-mono text-[0.875rem]" :title="f.value">{{ f.value }}</dd>
        </div>
      </dl>
    </section>

    <!-- 版本与升级 -->
    <section v-if="s && phase === 'running'" class="panel p-5">
      <div class="flex flex-wrap items-center gap-4">
        <div class="min-w-0 flex-1">
          <h3 class="flex items-center gap-2 font-semibold"><ArrowUpCircle class="text-accent" />版本与升级</h3>
          <p class="mt-1 text-sm text-ink-2">
            当前 v{{ s.version }}
            <template v-if="upd?.latest">
              · 私服最新 v{{ upd.latest }}
              <span v-if="upd.updateAvailable" class="tag ml-1 border-accent/50 text-accent">有新版本</span>
              <span v-else class="tag ml-1 border-ok/40 text-ok">已是最新</span>
            </template>
            <span v-else-if="upd?.error" class="text-bad"> · 检查失败：{{ upd.error }}</span>
            <span v-else class="text-ink-3"> · 检查中…</span>
          </p>
          <p v-if="upd && !upd.globalInstall" class="mt-1 text-sm text-warn">
            当前服务不是从 npm 全局安装目录运行的（如开发目录），升级只更新全局安装，不影响正在运行的这一份。
          </p>
          <p v-if="phase === 'running' && updating" class="mt-1 text-sm text-ink-2">已在新窗口执行升级，安装完成后服务会自动重启，本页随后自动刷新…</p>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-sm" :disabled="checking" @click="checkUpdate(true)"><RefreshCw :class="checking && 'animate-spin'" />检查更新</button>
          <button v-if="upd?.updateAvailable" class="btn-primary btn-sm" :disabled="updating" @click="selfUpdate"><ArrowUpCircle />升级到 v{{ upd.latest }}</button>
        </div>
      </div>
    </section>

    <!-- 配置迁移 -->
    <section v-if="s && phase === 'running'" class="panel p-5">
      <h3 class="flex items-center gap-2 font-semibold"><ArrowRightLeft class="text-accent" />配置迁移</h3>
      <p class="mt-1 text-sm text-ink-2">
        把方案、模型服务、代理、工作区、npm 源和 Clash 下载源打包成一个文件，在另一台电脑导入。工具可执行文件路径与机器相关，不导出。
        密钥在本机绑定当前 Windows 用户加密，换电脑无法直接使用：不设密码则不导出密钥；设密码则用该密码加密后一并导出。
      </p>
      <div class="mt-3 grid gap-4 md:grid-cols-2">
        <div class="rounded border border-line bg-base p-3 text-sm">
          <div class="mb-2 font-medium">导出</div>
          <input v-model="exportPw" type="password" class="input" placeholder="密码（可空；至少 6 位，用于加密密钥）" autocomplete="new-password" />
          <button class="btn btn-sm mt-2" :disabled="!!exportPw && exportPw.length < 6" @click="doExport"><Download />导出配置文件</button>
        </div>
        <div class="rounded border border-line bg-base p-3 text-sm">
          <div class="mb-2 font-medium">导入</div>
          <input type="file" accept=".json,application/json" class="block w-full text-sm text-ink-2" @change="pickBundle" />
          <template v-if="bundle">
            <p class="mt-2 text-ink-3">
              {{ bundle.exportedAt.slice(0, 10) }} 由 v{{ bundle.appVersion }} 导出：{{ bundle.plans.length }} 个方案、{{ bundle.providers.length }} 个模型服务、{{ bundle.proxies.length }} 个代理
              {{ bundle.withKeys ? '· 含加密的密钥' : '· 不含密钥' }}
            </p>
            <input v-if="bundle.withKeys" v-model="importPw" type="password" class="input mt-2" placeholder="导出时设置的密码" autocomplete="off" />
            <label class="mt-2 flex items-center gap-1.5"><input v-model="overwrite" type="checkbox" class="accent-accent" />同名（同 id）项覆盖本机现有配置</label>
            <button class="btn-primary btn-sm mt-2" :disabled="bundle.withKeys && !importPw" @click="doImport"><Upload />导入</button>
          </template>
        </div>
      </div>
    </section>

    <!-- 开机自启 -->
    <section v-if="s && phase === 'running'" class="panel p-5">
      <div class="flex flex-wrap items-center gap-4">
        <div class="min-w-0 flex-1">
          <h2 class="sec-title"><Power />开机自启</h2>
          <p class="mt-1 text-ink-3">
            {{
              !s.autostart.supported
                ? '仅支持 Windows。'
                : '登录 Windows 后自动在后台启动服务（写入当前用户的启动项，不需要管理员权限，不弹出窗口）。'
            }}
          </p>
          <p v-if="s.autostart.enabled && s.autostart.stale" class="mt-1 text-sm text-warn">
            启动项指向的程序路径已过期（例如升级了 Node 或移动了安装目录），重新开启一次即可修正；下次启动服务时也会自动修正。
          </p>
        </div>
        <button
          v-if="s.autostart.supported"
          role="switch"
          :aria-checked="s.autostart.enabled"
          :disabled="busy"
          class="relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-50"
          :class="s.autostart.enabled ? 'border-accent/60 bg-accent/30' : 'border-line-2 bg-panel-2'"
          :title="s.autostart.enabled ? '点击关闭' : '点击开启'"
          @click="toggleAutostart"
        >
          <span
            class="absolute top-1/2 size-5 -translate-y-1/2 rounded-full transition-all"
            :class="s.autostart.enabled ? 'left-6 bg-accent shadow-[0_0_10px_rgba(34,211,238,0.8)]' : 'left-1 bg-ink-3'"
          />
        </button>
      </div>
      <div v-if="s.autostart.enabled && s.autostart.command" class="mt-3 truncate rounded-lg bg-panel-2/60 px-3 py-2 font-mono text-[0.8125rem] text-ink-3" :title="s.autostart.command">
        {{ s.autostart.command }}
      </div>
    </section>

    <!-- 命令行 -->
    <section class="panel p-5">
      <h2 class="sec-title"><Terminal />命令行管理</h2>
      <div class="mt-3 grid gap-x-6 gap-y-1.5 font-mono text-[0.875rem] sm:grid-cols-2">
        <div v-for="c in [
          ['aicockpit-go', '打开界面（未运行则后台启动）'],
          ['aicockpit-go start', '后台启动服务'],
          ['aicockpit-go stop', '停止服务'],
          ['aicockpit-go restart', '重启服务'],
          ['aicockpit-go status', '查看状态'],
          ['aicockpit-go autostart on|off', '开启 / 关闭开机自启'],
        ]" :key="c[0]" class="flex gap-3">
          <span class="text-accent">{{ c[0] }}</span><span class="font-sans text-ink-3">{{ c[1] }}</span>
        </div>
      </div>
    </section>

    <!-- 日志 -->
    <section v-if="s && phase === 'running'" class="panel p-5">
      <div class="flex items-center justify-between gap-3">
        <h2 class="sec-title"><FileText />服务日志</h2>
        <div class="flex gap-2">
          <button v-if="logOpen" class="btn btn-sm" @click="loadLog"><RefreshCw />刷新</button>
          <button class="btn btn-sm" @click="logOpen = !logOpen; if (logOpen) loadLog();">{{ logOpen ? '收起' : '查看最近日志' }}</button>
        </div>
      </div>
      <p class="mt-1 truncate font-mono text-[0.8125rem] text-ink-3" :title="s.logFile">{{ s.logFile }}</p>
      <pre v-if="logOpen" class="mt-3 max-h-96 overflow-auto rounded-lg border border-line bg-black/40 p-3 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-ink-2">{{ log }}</pre>
    </section>

    <Modal v-if="confirmStop" title="停止服务" @close="confirmStop = false">
      <p class="text-ink-2">停止后网页界面将无法使用，需要在终端运行 <code class="font-mono text-accent">aicockpit-go</code> 重新启动。</p>
      <p class="mt-2 text-ink-3">已经从驾驶舱启动的工具窗口不受影响。</p>
      <template #footer>
        <button class="btn" @click="confirmStop = false">取消</button>
        <button class="btn-danger" @click="stop"><PowerOff />停止服务</button>
      </template>
    </Modal>
  </div>
</template>
