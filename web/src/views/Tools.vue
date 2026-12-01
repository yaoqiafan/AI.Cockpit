<script setup lang="ts">
import { ArrowUpCircle, Download, FolderOpen, HardDrive, Puzzle, RefreshCw, Settings2 } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import type { ToolView } from '../../../src/shared/types';
import { attempt, confirmUpdate, post, toast } from '../api';
import NpmRegistry from '../components/NpmRegistry.vue';
import StatusDot from '../components/StatusDot.vue';
import ToolBadge from '../components/ToolBadge.vue';
import { refreshLatest, refreshTools, refreshWorkspaces, store, updateState } from '../store';

const busy = ref(false);

async function detect() {
  busy.value = true;
  await attempt(() => refreshTools(true));
  busy.value = false;
  refreshLatest();
}

async function action(t: ToolView, a: 'install' | 'update') {
  if (a === 'update' && !confirmUpdate(t.name, t.detect?.version, store.latest[t.id]?.latest)) return;
  await attempt(() => post(`/tools/${t.id}/${a}`), `已在新窗口${a === 'install' ? '安装' : '更新'} ${t.name}，完成后点「重新检测」`);
}

async function reload() {
  const r = await attempt(() => post<{ errors: string[] }>('/tools/reload'));
  if (r) {
    await Promise.all([refreshTools(true), refreshWorkspaces()]);
    toast(r.errors.length ? `${r.errors.length} 个插件加载失败` : '插件已重新加载', r.errors.length ? 'err' : 'ok');
  }
}

const capLabels: Record<string, string> = {
  config: '配置',
  sessions: '会话',
  accounts: '账号',
  usage: '用量',
  install: '安装',
  localInstall: '本地安装',
  update: '更新',
  models: '模型列表',
};

onMounted(() => {
  if (!store.toolsDetected) detect();
  else refreshLatest();
});
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-end gap-2">
      <button class="btn" :disabled="busy" @click="detect"><RefreshCw :class="busy && 'animate-spin'" />{{ busy ? '检测中…' : '重新检测' }}</button>
    </div>

    <div class="grid gap-3">
      <div v-for="t in store.tools" :key="t.id" class="panel card-hover flex flex-wrap items-center gap-4 p-4">
        <ToolBadge :id="t.id" :name="t.name" size="lg" />
        <div class="min-w-56 flex-1">
          <div class="flex items-center gap-2">
            <RouterLink :to="`/tools/${t.id}`" class="text-lg font-semibold hover:text-accent">{{ t.name }}</RouterLink>
            <StatusDot :state="!t.detect ? 'idle' : t.detect.installed ? 'ok' : 'bad'" />
            <span v-if="!t.builtin" class="tag border-warn/40 text-warn">插件</span>
            <span class="tag border-line-2 text-ink-3">{{ t.kind === 'desktop' ? '桌面应用' : '终端' }}</span>
            <span class="font-mono text-[0.8125rem] text-ink-3">{{ t.detect?.installed ? t.detect.version : t.detect ? '未安装' : '' }}</span>
            <template v-if="t.detect?.installed">
              <span v-if="updateState(t.id) === 'newer'" class="tag border-accent/50 text-accent">可更新到 {{ store.latest[t.id].latest }}</span>
              <span v-else-if="updateState(t.id) === 'latest'" class="tag border-ok/40 text-ok">已是最新</span>
            </template>
          </div>
          <div class="mt-0.5 text-sm text-ink-2">{{ t.description }}</div>
          <div class="mt-1.5 flex flex-wrap gap-1">
            <span v-for="(v, k) in t.capabilities" v-show="v" :key="k" class="tag border-line-2 text-ink-3">{{ capLabels[k] ?? k }}</span>
          </div>
        </div>
        <div class="flex gap-1.5">
          <button v-if="t.detect && !t.detect.installed && t.capabilities.install" class="btn-primary btn-sm" @click="action(t, 'install')"><Download />在线安装</button>
          <RouterLink v-if="t.detect && !t.detect.installed" :to="`/tools/${t.id}?tab=install`" class="btn btn-sm"><HardDrive />本地安装 / 指定路径</RouterLink>
          <span v-if="t.exeOverride" class="tag border-warn/40 text-warn" :title="t.exeOverride">自定义路径</span>
          <button
            v-if="t.detect?.installed && t.capabilities.update && updateState(t.id) !== 'latest'"
            :class="updateState(t.id) === 'newer' ? 'btn-primary btn-sm' : 'btn btn-sm'"
            @click="action(t, 'update')"
          >
            <ArrowUpCircle />更新
          </button>
          <RouterLink :to="`/tools/${t.id}`" class="btn btn-sm"><Settings2 />管理</RouterLink>
        </div>
      </div>
    </div>

    <NpmRegistry />

    <section class="panel p-4">
      <h2 class="sec-title"><Puzzle />扩展：接入其他 AI 工具</h2>
      <p class="mt-2 text-[0.9375rem] text-ink-2">
        在插件目录放入实现 <code class="font-mono text-accent">ToolAdapter</code> 接口的 <code class="font-mono">.mjs</code> 文件（默认导出），
        然后点「重新加载插件」。同 id 的插件会覆盖内置适配器。
      </p>
      <div class="mt-2 flex items-center gap-1.5 font-mono text-sm break-all text-ink-3"><FolderOpen class="size-3.5!" />{{ store.pluginDir }}</div>
      <div v-for="e in store.pluginErrors" :key="e" class="mt-2 font-mono text-sm text-bad">{{ e }}</div>
      <button class="btn btn-sm mt-3" @click="reload"><RefreshCw />重新加载插件</button>
    </section>
  </div>
</template>
