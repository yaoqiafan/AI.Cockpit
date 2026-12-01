<script setup lang="ts">
import { AlertTriangle, CheckCircle2, ChevronRight, Info, RefreshCw, Stethoscope, Wrench, XCircle } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import type { DoctorItem } from '../../../src/shared/types';
import { attempt, get, post, toast } from '../api';

const items = ref<DoctorItem[] | null>(null);
const running = ref(false);
const fixing = ref('');
const showOk = ref(false);

const ICON = { ok: CheckCircle2, info: Info, warn: AlertTriangle, error: XCircle };
const COLOR = { ok: 'text-ok', info: 'text-accent', warn: 'text-warn', error: 'text-bad' };

const counts = computed(() => {
  const c = { ok: 0, info: 0, warn: 0, error: 0 };
  for (const i of items.value ?? []) c[i.level]++;
  return c;
});
const visible = computed(() => (items.value ?? []).filter((i) => showOk.value || i.level !== 'ok'));

async function check() {
  running.value = true;
  const r = await attempt(() => get<DoctorItem[]>('/doctor'));
  if (r) items.value = r;
  running.value = false;
}

async function fix(i: DoctorItem) {
  if (!i.fix) return;
  if (!confirm(`${i.fixLabel ?? '执行修复'}？`)) return;
  fixing.value = i.id;
  const r = await attempt(() => post<{ message: string }>(`/doctor/fix/${i.fix}`));
  fixing.value = '';
  if (r) {
    toast(r.message);
    await check();
  }
}

onMounted(check);
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-ink-2">一键检查代理、Clash、重复安装、工具与本服务的更新、npm 配置、私服、方案完整性等常见问题。</p>
      <button class="btn-primary shrink-0" :disabled="running" @click="check"><RefreshCw :class="running && 'animate-spin'" />{{ running ? '检查中…' : '重新检查' }}</button>
    </div>

    <div v-if="items" class="flex flex-wrap items-center gap-2 text-sm">
      <span class="tag border-bad/40 text-bad">错误 {{ counts.error }}</span>
      <span class="tag border-warn/40 text-warn">警告 {{ counts.warn }}</span>
      <span class="tag border-accent/40 text-accent">提示 {{ counts.info }}</span>
      <span class="tag border-ok/40 text-ok">正常 {{ counts.ok }}</span>
      <label class="ml-2 flex items-center gap-1.5 text-ink-2"><input v-model="showOk" type="checkbox" class="accent-accent" />显示正常项</label>
    </div>

    <div v-if="!items" class="panel flex flex-col items-center p-10 text-ink-3"><Stethoscope class="mb-3 size-8! animate-pulse" />正在检查，首次查询版本可能需要几十秒…</div>
    <div v-else-if="!visible.length" class="panel flex flex-col items-center p-10 text-ok"><CheckCircle2 class="mb-3 size-8!" />没有发现问题</div>

    <div v-else class="panel divide-y divide-line">
      <div v-for="i in visible" :key="i.id" class="flex items-start gap-3 p-3.5">
        <component :is="ICON[i.level]" class="mt-0.5 shrink-0" :class="COLOR[i.level]" />
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">{{ i.title }}</span>
            <span v-if="i.group" class="tag border-line-2 text-ink-3">{{ i.group }}</span>
          </div>
          <div v-if="i.detail" class="mt-0.5 text-sm break-all text-ink-2">{{ i.detail }}</div>
        </div>
        <div class="flex shrink-0 gap-1.5">
          <button v-if="i.fix" class="btn btn-sm" :disabled="fixing === i.id" @click="fix(i)"><Wrench />{{ fixing === i.id ? '处理中…' : (i.fixLabel ?? '修复') }}</button>
          <RouterLink v-if="i.link" :to="i.link" class="btn btn-sm">去处理<ChevronRight /></RouterLink>
        </div>
      </div>
    </div>
  </div>
</template>
