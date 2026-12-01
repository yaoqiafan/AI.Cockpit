<script setup lang="ts">
import { BarChart3, RefreshCw } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import type { UsageGroup, UsageSummary } from '../../../src/shared/types';
import { attempt, get } from '../api';

const RANGES = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
];
const AGENT_NAMES: Record<string, string> = { claude: 'Claude Code', opencode: 'opencode', antigravity: 'Antigravity', zcode: 'Z Code', codex: 'Codex', gemini: 'Gemini CLI' };

const days = ref(7);
const data = ref<UsageSummary | null>(null);
const loading = ref(false);
const tab = ref<'provider' | 'model' | 'daily'>('provider');

async function load(force = false) {
  loading.value = true;
  const r = await attempt(() => get<UsageSummary>(`/usage?days=${days.value}${force ? '&force=1' : ''}`));
  if (r) data.value = r;
  loading.value = false;
}

function pick(d: number) {
  days.value = d;
  void load();
}

const fmtTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const fmtCost = (n: number) => `$${n.toFixed(2)}`;
const fmtDate = (s: string) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s);

const groups = computed<UsageGroup[]>(() => (tab.value === 'provider' ? data.value?.byProvider : data.value?.byModel) ?? []);
const maxCost = computed(() => Math.max(0.0001, ...groups.value.map((g) => g.cost)));
const maxDayCost = computed(() => Math.max(0.0001, ...(data.value?.daily ?? []).map((d) => d.cost)));

onMounted(() => load());
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-ink-2">汇总本机各 AI 编程工具的 token 用量与估算费用（数据来自 ccusage 读取的本地会话日志）。</p>
      <div class="flex shrink-0 gap-2">
        <div class="flex overflow-hidden rounded border border-line text-sm">
          <button
            v-for="r in RANGES"
            :key="r.days"
            class="px-3 py-1.5"
            :class="days === r.days ? 'bg-accent/20 text-accent' : 'text-ink-2 hover:bg-panel-2'"
            :disabled="loading"
            @click="pick(r.days)"
          >
            {{ r.label }}
          </button>
        </div>
        <button class="btn" :disabled="loading" @click="load(true)"><RefreshCw :class="loading && 'animate-spin'" />刷新</button>
      </div>
    </div>

    <div v-if="!data" class="panel flex flex-col items-center p-10 text-ink-3">
      <BarChart3 class="mb-3 size-8! animate-pulse" />正在统计，首次运行需要下载 ccusage，可能要一分钟…
    </div>

    <template v-else>
      <div class="grid gap-3 sm:grid-cols-4">
        <div class="panel p-4">
          <div class="text-sm text-ink-3">估算费用</div>
          <div class="mt-1 font-mono text-2xl font-semibold">{{ fmtCost(data.totalCost) }}</div>
        </div>
        <div class="panel p-4">
          <div class="text-sm text-ink-3">输出 tokens</div>
          <div class="mt-1 font-mono text-2xl font-semibold">{{ fmtTok(data.totalOutput) }}</div>
        </div>
        <div class="panel p-4">
          <div class="text-sm text-ink-3">输入 tokens</div>
          <div class="mt-1 font-mono text-2xl font-semibold">{{ fmtTok(data.totalInput) }}</div>
        </div>
        <div class="panel p-4">
          <div class="text-sm text-ink-3">缓存 tokens</div>
          <div class="mt-1 font-mono text-2xl font-semibold">{{ fmtTok(data.totalCache) }}</div>
        </div>
      </div>
      <p class="text-sm text-ink-3">
        统计到的工具：{{ data.agents.map((a) => AGENT_NAMES[a] ?? a).join('、') || '无' }} · 自 {{ fmtDate(data.since) }} 起
        <template v-if="data.unpricedModels.length"> · 以下模型没有价格数据，费用按 0 计：{{ data.unpricedModels.join('、') }}</template>
      </p>

      <div class="panel p-4">
        <div class="mb-3 flex gap-1 text-sm">
          <button class="btn btn-sm" :class="tab === 'provider' && 'border-accent/60 text-accent'" @click="tab = 'provider'">按模型服务</button>
          <button class="btn btn-sm" :class="tab === 'model' && 'border-accent/60 text-accent'" @click="tab = 'model'">按模型</button>
          <button class="btn btn-sm" :class="tab === 'daily' && 'border-accent/60 text-accent'" @click="tab = 'daily'">按天</button>
        </div>

        <table v-if="tab !== 'daily'" class="w-full text-left text-sm">
          <thead class="text-ink-3">
            <tr>
              <th class="py-1.5 font-medium">{{ tab === 'provider' ? '模型服务' : '模型' }}</th>
              <th class="w-2/5 py-1.5 font-medium">费用</th>
              <th class="py-1.5 text-right font-medium">输出</th>
              <th class="py-1.5 text-right font-medium">输入</th>
              <th class="py-1.5 text-right font-medium">缓存</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in groups" :key="g.name" class="border-t border-line">
              <td class="py-1.5 font-mono">{{ g.name }}</td>
              <td class="py-1.5">
                <div class="flex items-center gap-2">
                  <div class="h-2 rounded bg-accent/60" :style="{ width: `${Math.max(1, (g.cost / maxCost) * 100)}%` }" />
                  <span class="font-mono">{{ fmtCost(g.cost) }}</span>
                </div>
              </td>
              <td class="py-1.5 text-right font-mono">{{ fmtTok(g.outputTokens) }}</td>
              <td class="py-1.5 text-right font-mono">{{ fmtTok(g.inputTokens) }}</td>
              <td class="py-1.5 text-right font-mono text-ink-3">{{ fmtTok(g.cacheTokens) }}</td>
            </tr>
          </tbody>
        </table>

        <table v-else class="w-full text-left text-sm">
          <thead class="text-ink-3">
            <tr>
              <th class="py-1.5 font-medium">日期</th>
              <th class="w-2/5 py-1.5 font-medium">费用</th>
              <th class="py-1.5 text-right font-medium">输出</th>
              <th class="py-1.5 font-medium">模型</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in data.daily" :key="d.date" class="border-t border-line">
              <td class="py-1.5 font-mono">{{ fmtDate(d.date) }}</td>
              <td class="py-1.5">
                <div class="flex items-center gap-2">
                  <div class="h-2 rounded bg-accent/60" :style="{ width: `${Math.max(1, (d.cost / maxDayCost) * 100)}%` }" />
                  <span class="font-mono">{{ fmtCost(d.cost) }}</span>
                </div>
              </td>
              <td class="py-1.5 text-right font-mono">{{ fmtTok(d.outputTokens) }}</td>
              <td class="py-1.5 font-mono text-xs text-ink-3">{{ d.models.join(', ') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!data.daily.length" class="py-6 text-center text-ink-3">这段时间没有用量记录</p>
      </div>
    </template>
  </div>
</template>
