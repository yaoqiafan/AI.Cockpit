<script setup lang="ts">
import { Check, FolderPlus, Pencil, Plus, Star, Trash2 } from 'lucide-vue-next';
import { ref } from 'vue';
import { attempt, del, post, put } from '../api';
import { refreshWorkspaces, store } from '../store';

const manual = ref('');
const picking = ref(false);
const renaming = ref<{ path: string; name: string } | null>(null);

async function add(path: string) {
  if (await attempt(() => post('/workspaces', { path }), '已添加')) {
    manual.value = '';
    await refreshWorkspaces();
  }
}

async function pick() {
  picking.value = true;
  const r = await attempt(() => post<{ path: string | null }>('/workspaces/pick'));
  picking.value = false;
  if (r?.path) await add(r.path);
}

async function setCurrent(path: string) {
  if (await attempt(() => post('/workspaces/current', { path }), '已设为当前工作区')) await refreshWorkspaces();
}

async function saveName() {
  const r = renaming.value!;
  if (await attempt(() => put('/workspaces', r))) {
    renaming.value = null;
    await refreshWorkspaces();
  }
}

async function remove(path: string) {
  if (!confirm(`从列表移除 ${path}？（不会删除目录）`)) return;
  if (await attempt(() => del(`/workspaces?path=${encodeURIComponent(path)}`), '已移除')) await refreshWorkspaces();
}
</script>

<template>
  <div class="space-y-4">
    <div class="panel flex flex-wrap items-end gap-2 p-4">
      <div class="min-w-64 flex-1">
        <label class="label">添加工作区</label>
        <input v-model="manual" class="input font-mono" placeholder="粘贴目录路径，或点右侧浏览" @keydown.enter="manual.trim() && add(manual.trim())" />
      </div>
      <button class="btn" :disabled="!manual.trim()" @click="add(manual.trim())"><Plus />添加</button>
      <button class="btn-primary" :disabled="picking" @click="pick"><FolderPlus />{{ picking ? '请在弹出的窗口中选择…' : '浏览…' }}</button>
    </div>

    <div class="panel divide-y divide-line">
      <div v-if="!store.workspaces.length" class="p-6 text-center text-ink-3">暂无工作区</div>
      <div v-for="w in store.workspaces" :key="w.path" class="flex flex-wrap items-center gap-3 px-4 py-3">
        <div class="min-w-0 flex-1">
          <div v-if="renaming?.path === w.path" class="flex gap-2">
            <input v-model="renaming.name" class="input max-w-60" @keydown.enter="saveName" @keydown.esc="renaming = null" />
            <button class="btn btn-sm" @click="saveName"><Check />确定</button>
          </div>
          <div v-else class="flex items-center gap-2">
            <span class="font-medium">{{ w.name }}</span>
            <span v-if="w.path === store.lastWorkspace" class="tag border-accent/50 text-accent">当前</span>
            <span v-if="!w.exists" class="tag border-bad/50 text-bad">目录不存在</span>
          </div>
          <div class="truncate font-mono text-[0.8125rem] text-ink-3" :title="w.path">{{ w.path }}</div>
        </div>
        <div class="flex gap-1.5">
          <button v-if="w.path !== store.lastWorkspace" class="btn btn-sm" :disabled="!w.exists" @click="setCurrent(w.path)"><Star />设为当前</button>
          <button class="btn btn-sm" @click="renaming = { path: w.path, name: w.name }"><Pencil />重命名</button>
          <button class="btn-danger btn-sm" @click="remove(w.path)"><Trash2 />移除</button>
        </div>
      </div>
    </div>
  </div>
</template>
