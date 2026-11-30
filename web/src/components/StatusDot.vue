<script setup lang="ts">
defineProps<{ state: 'ok' | 'bad' | 'warn' | 'idle' }>();
</script>

<template>
  <span class="relative inline-flex size-2.5 shrink-0">
    <span v-if="state === 'ok'" class="absolute inset-0 animate-ping rounded-full bg-ok/50 [animation-duration:2.4s]" />
    <span
      class="relative inline-block size-2.5 rounded-full"
      :class="{
        'bg-ok shadow-[0_0_8px_rgba(52,211,153,0.8)]': state === 'ok',
        'bg-bad shadow-[0_0_8px_rgba(248,113,113,0.7)]': state === 'bad',
        'bg-warn shadow-[0_0_8px_rgba(251,191,36,0.7)]': state === 'warn',
        'bg-ink-3': state === 'idle',
      }"
    />
  </span>
</template>
