<script setup lang="ts">
import type { Component } from 'vue';

defineProps<{ icon: Component; title: string; desc?: string }>();
</script>

<template>
  <div class="panel flex flex-col items-center px-6 py-12 text-center">
    <div class="mb-4 grid size-14 place-items-center rounded-2xl border border-line-2 bg-panel-2 text-ink-3">
      <component :is="icon" class="size-7!" />
    </div>
    <div class="font-semibold text-ink">{{ title }}</div>
    <p v-if="desc" class="mt-1.5 max-w-md text-sm text-ink-3">{{ desc }}</p>
    <div v-if="$slots.default" class="mt-5 flex gap-2">
      <slot />
    </div>
  </div>
</template>
