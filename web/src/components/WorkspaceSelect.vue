<script setup lang="ts">
import { store } from '../store';

const model = defineModel<string | undefined>();
defineProps<{ allowEmpty?: string }>();
</script>

<template>
  <select v-model="model" class="input">
    <option v-if="allowEmpty !== undefined" :value="undefined">{{ allowEmpty }}</option>
    <option v-for="w in store.workspaces" :key="w.path" :value="w.path">{{ w.name }} — {{ w.path }}</option>
  </select>
</template>
