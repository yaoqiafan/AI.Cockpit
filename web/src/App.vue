<script setup lang="ts">
import { computed, onMounted, ref, type Component } from 'vue';
import { useRoute } from 'vue-router';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  FolderOpen,
  Gauge,
  Globe,
  History,
  Info,
  Menu,
  Plug,
  Power,
  Puzzle,
  Rocket,
  Server,
  Stethoscope,
  Wrench,
  X,
  XCircle,
} from 'lucide-vue-next';
import { get, toasts } from './api';
import { refreshAll, store } from './store';

const route = useRoute();
const ready = ref(false);
const fatal = ref('');
const navOpen = ref(false);

// 字号：s / m / l，记在浏览器本地
type Size = 's' | 'm' | 'l';
function readSize(): Size {
  try {
    const v = localStorage.getItem('cockpit-font-size');
    return v === 's' || v === 'l' ? v : 'm';
  } catch {
    return 'm';
  }
}
const size = ref<Size>(readSize());
function setSize(v: Size) {
  size.value = v;
  document.documentElement.dataset.size = v;
  try {
    localStorage.setItem('cockpit-font-size', v);
  } catch {
    /* ignore */
  }
}
setSize(size.value);

interface NavItem {
  to: string;
  label: string;
  icon: Component;
  desc: string;
}

const groups: Array<{ title: string; items: NavItem[] }> = [
  {
    title: '工作台',
    items: [
      { to: '/', label: '驾驶舱', icon: Gauge, desc: '一键启动方案，查看工具状态' },
      { to: '/plans', label: '方案', icon: Rocket, desc: '工具 × 模型服务 × 代理，打包成一键启动项' },
      { to: '/sessions', label: '会话历史', icon: History, desc: '跨工具浏览、恢复、清理会话' },
      { to: '/usage', label: '用量', icon: BarChart3, desc: '各工具的 token 用量与费用汇总' },
    ],
  },
  {
    title: '配置',
    items: [
      { to: '/providers', label: '模型服务', icon: Server, desc: 'API 端点与密钥，可被多个方案复用' },
      { to: '/tools', label: '工具', icon: Wrench, desc: '安装、配置、账号与用量' },
      { to: '/skills', label: '技能', icon: Puzzle, desc: '各工具的 Skill 一览，一键共享给其他工具' },
      { to: '/mcp', label: 'MCP', icon: Plug, desc: '各工具的 MCP 服务一览，一键同步给其他工具' },
      { to: '/proxies', label: '代理', icon: Globe, desc: '多组 HTTP 代理与连通性测试' },
      { to: '/workspaces', label: '工作区', icon: FolderOpen, desc: '常用项目目录' },
    ],
  },
  {
    title: '系统',
    items: [
      { to: '/doctor', label: '环境体检', icon: Stethoscope, desc: '一键检查代理、重复安装、更新、npm 与私服等常见问题' },
      { to: '/service', label: '服务', icon: Power, desc: '服务状态、开机自启、升级、配置迁移' },
      { to: '/docs', label: '使用文档', icon: BookOpen, desc: '功能说明、离线安装与插件开发' },
    ],
  },
];

function active(to: string) {
  return to === '/' ? route.path === '/' : route.path.startsWith(to);
}

const current = computed(() => groups.flatMap((g) => g.items).find((n) => active(n.to)));

const toastIcon = { ok: CheckCircle2, err: XCircle, info: Info } as const;

// 侧栏底部的服务状态：每 10 秒探测一次
const alive = ref(true);
async function probe() {
  try {
    await get('/ping');
    alive.value = true;
  } catch {
    alive.value = false;
  }
}
setInterval(probe, 10000);

onMounted(async () => {
  try {
    await refreshAll();
    ready.value = true;
  } catch (e) {
    fatal.value = (e as Error).message;
  }
});
</script>

<template>
  <div class="flex min-h-screen">
    <!-- 侧边导航 -->
    <aside
      class="fixed inset-y-0 left-0 z-30 flex w-60 shrink-0 flex-col border-r border-line bg-panel/95 backdrop-blur transition-transform md:sticky md:top-0 md:h-screen md:translate-x-0"
      :class="navOpen ? 'translate-x-0' : '-translate-x-full'"
    >
      <div class="flex items-center gap-3 px-5 pt-5 pb-4">
        <!-- Logo -->
        <svg viewBox="0 0 32 32" class="size-9 shrink-0" aria-hidden="true">
          <defs>
            <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#67e8f9" />
              <stop offset="1" stop-color="#818cf8" />
            </linearGradient>
          </defs>
          <rect width="32" height="32" rx="8" fill="#111827" />
          <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="url(#lg)" stroke-opacity=".5" />
          <path d="M7 22.5 16 8l9 14.5" stroke="url(#lg)" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="16" cy="19.5" r="2.6" fill="#fbbf24" />
        </svg>
        <div class="min-w-0">
          <div class="font-mono text-lg leading-tight font-bold tracking-wider">
            <span class="bg-gradient-to-r from-cyan-300 to-indigo-300 bg-clip-text text-transparent">AI COCKPIT</span>
          </div>
          <div class="font-mono text-xs text-ink-3">v{{ store.version || '…' }}</div>
        </div>
        <button class="btn-ghost btn-sm ml-auto md:hidden" aria-label="关闭菜单" @click="navOpen = false"><X /></button>
      </div>

      <nav class="flex-1 overflow-y-auto px-3 pb-4">
        <div v-for="g in groups" :key="g.title" class="mt-3">
          <div class="px-3 pb-1.5 text-xs font-medium tracking-widest text-ink-3">{{ g.title }}</div>
          <RouterLink
            v-for="n in g.items"
            :key="n.to"
            :to="n.to"
            class="group relative mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-[0.9375rem] transition-colors"
            :class="active(n.to) ? 'bg-accent/10 text-accent' : 'text-ink-2 hover:bg-panel-2 hover:text-ink'"
            @click="navOpen = false"
          >
            <span
              v-if="active(n.to)"
              class="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-accent shadow-[0_0_10px_rgba(34,211,238,0.8)]"
            />
            <component :is="n.icon" :class="active(n.to) ? 'text-accent' : 'text-ink-3 group-hover:text-ink-2'" />
            {{ n.label }}
          </RouterLink>
        </div>
      </nav>

      <RouterLink to="/service" class="block border-t border-line px-5 py-3 font-mono text-xs text-ink-3 hover:text-ink-2" @click="navOpen = false">
        <div class="flex items-center gap-2">
          <span
            class="size-1.5 rounded-full"
            :class="alive ? 'bg-ok shadow-[0_0_6px_rgba(52,211,153,0.9)]' : 'bg-bad shadow-[0_0_6px_rgba(248,113,113,0.9)]'"
          />
          {{ alive ? '本地服务运行中' : '无法连接本地服务' }}
        </div>
      </RouterLink>
    </aside>
    <div v-if="navOpen" class="fixed inset-0 z-20 bg-black/60 backdrop-blur-sm md:hidden" @click="navOpen = false" />

    <main class="min-w-0 flex-1">
      <header class="sticky top-0 z-10 border-b border-line bg-base/75 backdrop-blur-md">
        <div class="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3.5 md:px-8">
          <button class="btn btn-sm md:hidden" aria-label="菜单" @click="navOpen = !navOpen"><Menu /></button>
          <div v-if="current" class="hidden size-9 place-items-center rounded-lg border border-accent/30 bg-accent/10 text-accent sm:grid">
            <component :is="current.icon" />
          </div>
          <div class="min-w-0 flex-1">
            <h1 class="text-lg leading-tight font-semibold">{{ route.meta.title }}</h1>
            <p v-if="current" class="hidden truncate text-sm text-ink-3 sm:block">{{ current.desc }}</p>
          </div>
          <div class="flex items-center overflow-hidden rounded-lg border border-line-2 bg-panel" role="group" aria-label="字号">
            <button
              v-for="s in (['s', 'm', 'l'] as const)"
              :key="s"
              class="px-2.5 py-1 font-semibold transition-colors"
              :class="[size === s ? 'bg-accent/15 text-accent' : 'text-ink-3 hover:text-ink', { s: 'text-xs', m: 'text-sm', l: 'text-base' }[s]]"
              :title="{ s: '小字号', m: '中字号', l: '大字号' }[s]"
              @click="setSize(s)"
            >
              A
            </button>
          </div>
        </div>
      </header>

      <div class="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <div v-if="fatal" class="panel flex gap-4 border-bad/40 p-6">
          <AlertTriangle class="size-6! text-bad" />
          <div>
            <div class="font-semibold text-bad">无法连接后端服务</div>
            <p class="mt-2 text-ink-2">{{ fatal }}</p>
            <p class="mt-2 text-ink-3">请在终端重新运行 <code class="font-mono text-accent">aicockpit-go</code> 打开界面。</p>
          </div>
        </div>
        <RouterView v-else-if="ready" v-slot="{ Component }">
          <Transition name="page" mode="out-in">
            <component :is="Component" :key="route.path" />
          </Transition>
        </RouterView>
        <div v-else class="flex items-center gap-3 font-mono text-ink-3">
          <span class="size-4 animate-spin rounded-full border-2 border-line-2 border-t-accent" />
          loading…
        </div>
      </div>
    </main>

    <!-- 提示 -->
    <div class="pointer-events-none fixed right-4 bottom-4 z-50 flex max-w-[calc(100vw-2rem)] flex-col gap-2">
      <TransitionGroup name="toast">
        <div
          v-for="t in toasts"
          :key="t.id"
          class="pointer-events-auto flex max-w-md items-start gap-2.5 rounded-xl border bg-panel-2/95 px-4 py-3 text-[0.9375rem] shadow-2xl backdrop-blur"
          :class="{ 'border-ok/40': t.kind === 'ok', 'border-bad/50': t.kind === 'err', 'border-line-2': t.kind === 'info' }"
        >
          <component
            :is="toastIcon[t.kind]"
            class="mt-0.5"
            :class="{ 'text-ok': t.kind === 'ok', 'text-bad': t.kind === 'err', 'text-accent': t.kind === 'info' }"
          />
          <span class="text-ink">{{ t.text }}</span>
        </div>
      </TransitionGroup>
    </div>
  </div>
</template>

<style>
.page-enter-active,
.page-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}
.page-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.page-leave-to {
  opacity: 0;
}
.toast-enter-active,
.toast-leave-active {
  transition: all 0.25s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(24px);
}
@media (prefers-reduced-motion: reduce) {
  .page-enter-active,
  .page-leave-active,
  .toast-enter-active,
  .toast-leave-active {
    transition: none;
  }
}
</style>
