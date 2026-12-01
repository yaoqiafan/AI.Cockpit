<script setup lang="ts">
import type { ProviderCheck } from '../../../src/shared/types';

// 模型服务 / 方案连通测试结果

defineProps<{ check: ProviderCheck }>();

const reach = (r?: { ms?: number; error?: string }) => (!r ? '未配置代理' : r.error ? `不通（${r.error}）` : `${r.ms} ms`);
</script>

<template>
  <div class="rounded border border-line bg-base p-2.5 text-[0.8125rem]">
    <div class="text-ink-3">
      请求经 {{ check.proxy }}
      <span v-if="!check.keySet" class="text-warn">· 未设置密钥，只测了可达性</span>
    </div>
    <div v-for="(r, proto) in check.results" :key="proto" class="mt-1.5">
      <div class="flex flex-wrap items-baseline gap-x-2">
        <span class="font-mono font-medium">{{ proto }}</span>
        <template v-if="r.auth">
          <span :class="r.auth.ok ? 'text-ok' : 'text-bad'">{{ r.auth.ok ? '✓' : '✗' }} {{ r.auth.verdict }}</span>
          <span v-if="r.auth.ms" class="font-mono text-ink-3">{{ r.auth.ms }} ms</span>
        </template>
      </div>
      <div v-if="r.auth?.detail" class="font-mono break-all text-ink-3">{{ r.auth.detail }}</div>
      <div class="font-mono text-ink-3">直连 {{ reach(r.direct) }} · 代理 {{ reach(r.viaProxy) }}</div>
    </div>
    <div v-if="check.proxyAdvice" class="mt-1.5 text-warn">建议：{{ check.proxyAdvice }}</div>
  </div>
</template>
