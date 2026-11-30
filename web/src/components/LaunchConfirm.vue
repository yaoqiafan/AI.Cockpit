<script setup lang="ts">
import { confirmPending, pendingLaunch } from '../launch';
import Modal from './Modal.vue';
</script>

<template>
  <Modal v-if="pendingLaunch.open" :title="`启动「${pendingLaunch.title}」前请确认`" @close="pendingLaunch.open = false">
    <ul class="space-y-2">
      <li v-for="(w, i) in pendingLaunch.warnings" :key="i" class="flex gap-2 text-[0.9375rem] text-warn">
        <span>▲</span><span>{{ w }}</span>
      </li>
    </ul>
    <template #footer>
      <button class="btn" @click="pendingLaunch.open = false">取消</button>
      <button class="btn-primary" @click="confirmPending">仍然启动</button>
    </template>
  </Modal>
</template>
