<script setup lang="ts">
import { Gauge, PackageSearch, Save } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import { attempt, get, post, put, toast } from '../api';
import { refreshLatest } from '../store';

interface Mirror {
  id: string;
  name: string;
  url: string;
}

const mirrors = ref<Mirror[]>([]);
/** 已保存的源（'' = 跟随 npm 配置） */
const saved = ref('');
/** 选择：'' 跟随 npm 配置 / 某个镜像的 url / 'custom' */
const choice = ref('');
const custom = ref('');
const speeds = ref<Record<string, { ms?: number; error?: string }>>({});
const testing = ref(false);

const target = computed(() => (choice.value === 'custom' ? custom.value.trim() : choice.value));
const dirty = computed(() => normalize(target.value) !== saved.value);
const label = computed(() => {
  if (!saved.value) return '跟随 npm 配置';
  return mirrors.value.find((m) => m.url === saved.value)?.name ?? saved.value;
});

function normalize(u: string) {
  const s = u.trim();
  return !s || s.endsWith('/') ? s : `${s}/`;
}

function syncChoice() {
  if (!saved.value || mirrors.value.some((m) => m.url === saved.value)) choice.value = saved.value;
  else {
    choice.value = 'custom';
    custom.value = saved.value;
  }
}

async function load() {
  const r = await attempt(() => get<{ current: string; mirrors: Mirror[] }>('/npm-registry'));
  if (!r) return;
  mirrors.value = r.mirrors;
  saved.value = r.current;
  syncChoice();
}

async function save() {
  const r = await attempt(() => put<{ current: string }>('/npm-registry', { url: target.value }));
  if (!r) return;
  saved.value = r.current;
  toast(`npm 源已切换为：${label.value}`);
  refreshLatest(true);
}

async function test() {
  testing.value = true;
  const urls = mirrors.value.map((m) => m.url);
  if (choice.value === 'custom' && custom.value.trim()) urls.push(custom.value.trim());
  const r = await attempt(() => post<Array<{ url: string; ms?: number; error?: string }>>('/npm-registry/test', { urls }));
  if (r) speeds.value = Object.fromEntries(r.map((x) => [x.url, x]));
  testing.value = false;
}

function speedOf(url: string) {
  const s = speeds.value[normalize(url)];
  if (!s) return '';
  return s.ms !== undefined ? `${s.ms} ms` : '失败';
}

onMounted(load);
</script>

<template>
  <section class="panel p-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="sec-title"><PackageSearch />npm 镜像源</h2>
      <span class="text-sm text-ink-3">当前：<span class="text-ink-2">{{ label }}</span></span>
    </div>
    <p class="mt-1 text-sm text-ink-2">
      用于 <b>opencode</b> 的在线安装、更新（含本地 .tgz 安装时下载依赖）和最新版本查询。国内镜像直连、不走代理；
      「跟随 npm 配置」则使用你 <code class="font-mono">.npmrc</code> 里的设置。Claude Code 原生版用 <code class="font-mono">claude update</code> 走官方渠道，不受此设置影响。
    </p>
    <div class="mt-3 grid gap-1.5 sm:grid-cols-2">
      <label class="flex items-center gap-2 text-sm">
        <input v-model="choice" type="radio" value="" class="accent-accent" />跟随 npm 配置（不覆盖）
      </label>
      <label v-for="m in mirrors" :key="m.id" class="flex items-center gap-2 text-sm">
        <input v-model="choice" type="radio" :value="m.url" class="accent-accent" />
        {{ m.name }}
        <span class="truncate font-mono text-xs text-ink-3">{{ m.url }}</span>
        <span v-if="speedOf(m.url)" class="font-mono text-xs" :class="speeds[m.url]?.ms !== undefined ? 'text-ok' : 'text-bad'">{{ speedOf(m.url) }}</span>
      </label>
      <label class="flex items-center gap-2 text-sm sm:col-span-2">
        <input v-model="choice" type="radio" value="custom" class="accent-accent" />自定义
        <input v-model="custom" class="input flex-1 font-mono" placeholder="https://registry.example.com/" @focus="choice = 'custom'" />
        <span v-if="choice === 'custom' && speedOf(custom)" class="font-mono text-xs">{{ speedOf(custom) }}</span>
      </label>
    </div>
    <div class="mt-3 flex gap-2">
      <button class="btn-primary btn-sm" :disabled="!dirty || (choice === 'custom' && !custom.trim())" @click="save"><Save />保存</button>
      <button class="btn btn-sm" :disabled="testing" @click="test"><Gauge :class="testing && 'animate-pulse'" />{{ testing ? '测速中…' : '测速' }}</button>
    </div>
  </section>
</template>
