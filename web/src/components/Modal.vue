<script setup lang="ts">
import { X } from 'lucide-vue-next';

defineProps<{ title: string; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/65 p-4 pt-[8vh] backdrop-blur-sm"
      @mousedown.self="emit('close')"
      @keydown.esc="emit('close')"
    >
      <div class="panel modal-in w-full bg-panel! shadow-2xl ring-1 ring-white/5" :class="wide ? 'max-w-3xl' : 'max-w-lg'" role="dialog" aria-modal="true">
        <div class="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 class="flex items-center gap-2 text-lg font-semibold">
            <span class="h-4 w-1 rounded-full bg-accent" />
            {{ title }}
          </h2>
          <button class="btn-ghost btn-sm" aria-label="关闭" @click="emit('close')"><X /></button>
        </div>
        <div class="p-5">
          <slot />
        </div>
        <div v-if="$slots.footer" class="flex justify-end gap-2 rounded-b-xl border-t border-line bg-panel-2/50 px-5 py-3">
          <slot name="footer" />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-in {
  animation: modal-in 0.18s ease-out;
}
@keyframes modal-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
}
@media (prefers-reduced-motion: reduce) {
  .modal-in {
    animation: none;
  }
}
</style>
