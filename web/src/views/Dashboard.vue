<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { AppWindow, Download, FolderOpen, Globe, Pencil, Play, Plus, RefreshCw, Rocket, RotateCcw, Server, Terminal, Wrench } from 'lucide-vue-next';
import { attempt, post } from '../api';
import EmptyState from '../components/EmptyState.vue';
import LaunchConfirm from '../components/LaunchConfirm.vue';
import StatusDot from '../components/StatusDot.vue';
import ToolBadge from '../components/ToolBadge.vue';
import WorkspaceSelect from '../components/WorkspaceSelect.vue';
import { launchPlan, launchTool } from '../launch';
import { providerName, proxyLabel, refreshTools, refreshWorkspaces, store, toolName } from '../store';

const detecting = ref(false);
const cwd = ref<string | undefined>(store.lastWorkspace);

async function detect() {
  detecting.value = true;
  await attempt(() => refreshTools(true));
  detecting.value = false;
}

async function setCwd(p: string | undefined) {
  cwd.value = p;
  if (p) await attempt(() => post('/workspaces/current', { path: p }));
  await refreshWorkspaces();
}

const installed = computed(() => store.tools.filter((t) => t.detect?.installed));
const defaultProxy = computed(() => store.proxies.find((p) => p.id === store.defaultProxyId));

const stats = computed(() => [
  {
    label: '已安装工具',
    value: store.toolsDetected ? `${installed.value.length}/${store.tools.length}` : '…',
    icon: Wrench,
    to: '/tools',
    tone: 'text-accent',
  },
  { label: '方案', value: String(store.plans.length), icon: Rocket, to: '/plans', tone: 'text-indigo-300' },
  { label: '模型服务', value: String(store.providers.length), icon: Server, to: '/providers', tone: 'text-emerald-300' },
  { label: '默认代理', value: defaultProxy.value?.name ?? '未设置', icon: Globe, to: '/proxies', tone: 'text-amber-300' },
]);

const planTool = (toolId: string) => store.tools.find((t) => t.id === toolId);

onMounted(() => {
  if (!store.toolsDetected) detect();
});
</script>

<template>
  <div class="space-y-8">
    <!-- 概览 -->
    <section class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <RouterLink v-for="s in stats" :key="s.label" :to="s.to" class="panel card-hover flex items-center gap-3 p-4">
        <div class="icon-tile" :class="s.tone"><component :is="s.icon" /></div>
        <div class="min-w-0">
          <div class="text-sm text-ink-3">{{ s.label }}</div>
          <div class="truncate text-xl font-semibold">{{ s.value }}</div>
        </div>
      </RouterLink>
    </section>

    <!-- 工作区 -->
    <section class="panel flex flex-wrap items-end gap-3 p-4">
      <div class="icon-tile self-center"><FolderOpen /></div>
      <div class="min-w-64 flex-1">
        <label class="label">当前工作区（方案未固定目录时使用）</label>
        <WorkspaceSelect :model-value="cwd" allow-empty="（用户主目录）" @update:model-value="setCwd" />
      </div>
      <RouterLink to="/workspaces" class="btn"><Pencil />管理工作区</RouterLink>
    </section>

    <!-- 方案快速启动 -->
    <section>
      <div class="mb-3 flex items-center justify-between">
        <h2 class="sec-title"><Rocket />方案 · 一键启动</h2>
        <RouterLink v-if="store.plans.length" to="/plans" class="btn btn-sm"><Pencil />编辑方案</RouterLink>
      </div>
      <EmptyState v-if="!store.plans.length" :icon="Rocket" title="还没有方案" desc="方案 = 工具 × 模型服务 × 代理，例如「Claude Code + DeepSeek」，创建后可在这里一键启动。">
        <RouterLink to="/plans" class="btn-primary"><Plus />创建方案</RouterLink>
      </EmptyState>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="p in store.plans" :key="p.id" class="panel card-hover flex flex-col p-4">
          <div class="flex items-start gap-3">
            <ToolBadge :id="p.toolId" :name="toolName(p.toolId)" />
            <div class="min-w-0 flex-1">
              <div class="truncate font-semibold" :title="p.name">{{ p.name }}</div>
              <div class="truncate text-sm text-ink-3">{{ toolName(p.toolId) }}</div>
            </div>
            <StatusDot v-if="store.toolsDetected" :state="planTool(p.toolId)?.detect?.installed ? 'ok' : 'bad'" />
          </div>
          <div class="mt-3 flex flex-wrap gap-1.5">
            <span class="tag border-line-2 text-ink-2"><Server class="size-3.5!" />{{ providerName(p.providerId) }}</span>
            <span v-if="p.model" class="tag border-accent/30 text-accent">{{ p.model }}</span>
            <span class="tag border-line-2 text-ink-3"><Globe class="size-3.5!" />{{ proxyLabel(p.proxy) }}</span>
          </div>
          <div v-if="p.workspace" class="mt-2 flex items-center gap-1.5 truncate font-mono text-[0.8125rem] text-ink-3" :title="p.workspace">
            <FolderOpen class="size-3.5!" />{{ p.workspace }}
          </div>
          <div class="mt-auto flex gap-2 pt-4">
            <button class="btn-primary flex-1" @click="launchPlan(p, p.workspace ? undefined : cwd)"><Play />启动</button>
            <button class="btn" title="继续最近会话" @click="launchPlan(p, p.workspace ? undefined : cwd, { continueLast: true })">
              <RotateCcw />继续
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- 工具状态 -->
    <section>
      <div class="mb-3 flex items-center justify-between">
        <h2 class="sec-title"><Wrench />工具状态</h2>
        <button class="btn btn-sm" :disabled="detecting" @click="detect">
          <RefreshCw :class="detecting && 'animate-spin'" />{{ detecting ? '检测中…' : '重新检测' }}
        </button>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <div v-for="t in store.tools" :key="t.id" class="panel card-hover flex items-center gap-4 p-4">
          <ToolBadge :id="t.id" :name="t.name" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <RouterLink :to="`/tools/${t.id}`" class="font-semibold hover:text-accent">{{ t.name }}</RouterLink>
              <StatusDot :state="!t.detect ? 'idle' : t.detect.installed ? 'ok' : 'bad'" />
            </div>
            <div class="font-mono text-[0.8125rem] text-ink-3">
              {{ !t.detect ? '检测中…' : t.detect.installed ? t.detect.version || '已安装' : '未安装' }}
            </div>
          </div>
          <button v-if="t.detect?.installed" class="btn btn-sm" title="使用工具自身的默认配置（官方账号）启动" @click="launchTool(t.id, cwd)">
            <component :is="t.kind === 'desktop' ? AppWindow : Terminal" />{{ t.kind === 'desktop' ? '打开' : '直接启动' }}
          </button>
          <RouterLink v-else-if="t.detect" :to="`/tools/${t.id}?tab=install`" class="btn btn-sm"><Download />去安装</RouterLink>
        </div>
      </div>
      <p v-if="store.toolsDetected && !installed.length" class="mt-3 text-ink-3">尚未检测到已安装的工具。</p>
    </section>

    <LaunchConfirm />
  </div>
</template>
