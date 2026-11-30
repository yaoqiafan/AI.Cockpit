<script setup lang="ts">
import { computed } from 'vue';

// 工具徽标：不使用各家商标，用名称首字母 + 由 id 派生的固定配色
const props = withDefaults(defineProps<{ id: string; name: string; size?: 'sm' | 'md' | 'lg' }>(), { size: 'md' });

const palette: Record<string, [string, string]> = {
  'claude-code': ['#f59e0b', '#ea580c'],
  'antigravity-cli': ['#60a5fa', '#a855f7'],
  'antigravity-app': ['#93c5fd', '#7c3aed'],
  'zcode-cli': ['#34d399', '#2563eb'],
  zcode: ['#6ee7b7', '#1d4ed8'],
  opencode: ['#22d3ee', '#6366f1'],
};

const colors = computed<[string, string]>(() => {
  if (palette[props.id]) return palette[props.id];
  let h = 0;
  for (const ch of props.id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return [`hsl(${h} 80% 60%)`, `hsl(${(h + 40) % 360} 70% 48%)`];
});

const letters = computed(() => {
  const words = props.name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  const s = words.length > 1 ? words[0][0] + words[1][0] : props.name.slice(0, 2);
  return s.toUpperCase();
});

const sizeCls = computed(() => ({ sm: 'size-7 text-[0.7rem] rounded-md', md: 'size-10 text-sm rounded-lg', lg: 'size-14 text-lg rounded-xl' })[props.size]);
</script>

<template>
  <span
    class="grid shrink-0 place-items-center font-mono font-bold tracking-tight text-black/80 shadow-[0_6px_16px_-8px_rgba(0,0,0,0.8)] ring-1 ring-white/15 ring-inset"
    :class="sizeCls"
    :style="{ background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]})` }"
    aria-hidden="true"
  >
    {{ letters }}
  </span>
</template>
