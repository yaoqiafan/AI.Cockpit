<script setup lang="ts">
import { Pencil, Plus, Save, Star, Trash2, X, Zap } from 'lucide-vue-next';
import { ref } from 'vue';
import type { ProxyEntry } from '../../../src/shared/types';
import { attempt, del, post, put } from '../api';
import Modal from '../components/Modal.vue';
import { refreshProxies, store } from '../store';

interface TestResult {
  tcpMs: number | null;
  httpMs?: number;
  status?: number;
  ip?: string;
  location?: string;
  error?: string;
}

const editing = ref<(Omit<ProxyEntry, 'id'> & { id?: string }) | null>(null);
const results = ref<Record<string, TestResult>>({});
const testing = ref<string | null>(null);

async function save() {
  const d = editing.value!;
  const ok = await attempt(() => (d.id ? put(`/proxies/${d.id}`, d) : post('/proxies', d)), '已保存');
  if (ok) {
    editing.value = null;
    await refreshProxies();
  }
}

async function remove(p: ProxyEntry) {
  if (!confirm(`删除代理「${p.name}」？`)) return;
  if (await attempt(() => del(`/proxies/${p.id}`), '已删除')) await refreshProxies();
}

async function setDefault(p: ProxyEntry) {
  if (await attempt(() => post(`/proxies/${p.id}/default`), `默认代理已切换为 ${p.name}`)) await refreshProxies();
}

async function test(p: ProxyEntry) {
  testing.value = p.id;
  const r = await attempt(() => post<TestResult>(`/proxies/${p.id}/test`));
  if (r) results.value[p.id] = r;
  testing.value = null;
}
</script>

<template>
  <div>
    <div class="mb-4 flex items-center justify-between gap-3">
      <p class="text-ink-2">方案代理选「自动」时：需要代理的模型服务（及官方账号）走<b class="text-ink">默认代理</b>，国内服务直连。</p>
      <button class="btn-primary shrink-0" @click="editing = { name: '', host: '127.0.0.1', port: 7890 }"><Plus />添加代理</button>
    </div>

    <div class="grid gap-3 md:grid-cols-2">
      <div v-for="p in store.proxies" :key="p.id" class="panel p-4" :class="p.id === store.defaultProxyId && 'border-accent/50'">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-2 font-semibold">
              {{ p.name }}
              <span v-if="p.id === store.defaultProxyId" class="tag border-accent/50 text-accent">默认</span>
            </div>
            <div class="mt-0.5 font-mono text-sm text-ink-3">http://{{ p.host }}:{{ p.port }}</div>
          </div>
          <div class="flex shrink-0 flex-wrap justify-end gap-1.5">
            <button class="btn btn-sm" :disabled="testing === p.id" @click="test(p)"><Zap :class="testing === p.id && 'animate-pulse'" />{{ testing === p.id ? '测试中' : '测试' }}</button>
            <button v-if="p.id !== store.defaultProxyId" class="btn btn-sm" @click="setDefault(p)"><Star />设为默认</button>
            <button class="btn btn-sm" @click="editing = { ...p }"><Pencil />编辑</button>
            <button class="btn-danger btn-sm" @click="remove(p)"><Trash2 />删除</button>
          </div>
        </div>
        <div v-if="results[p.id]" class="mt-3 rounded border border-line bg-base p-2 font-mono text-[0.8125rem]">
          <template v-if="results[p.id].error">
            <div class="text-bad">{{ results[p.id].error }}</div>
          </template>
          <template v-else>
            <div class="text-ok">TCP {{ results[p.id].tcpMs }} ms · HTTP {{ results[p.id].status }} · {{ results[p.id].httpMs }} ms</div>
            <div class="text-ink-2">出口 IP {{ results[p.id].ip }} · {{ results[p.id].location }}</div>
          </template>
        </div>
      </div>
    </div>

    <Modal v-if="editing" :title="editing.id ? '编辑代理' : '添加代理'" @close="editing = null">
      <div class="grid gap-4 sm:grid-cols-[1fr_120px]">
        <div class="sm:col-span-2">
          <label class="label">名称 *</label>
          <input v-model="editing.name" class="input" placeholder="公司 / 家" />
        </div>
        <div>
          <label class="label">地址 *</label>
          <input v-model="editing.host" class="input font-mono" />
        </div>
        <div>
          <label class="label">端口 *</label>
          <input v-model.number="editing.port" type="number" min="1" max="65535" class="input font-mono" />
        </div>
      </div>
      <p class="mt-3 text-sm text-ink-3">仅支持 HTTP 代理（Clash / Mihomo 的混合端口即可）。</p>
      <template #footer>
        <button class="btn" @click="editing = null"><X />取消</button>
        <button class="btn-primary" :disabled="!editing.name.trim()" @click="save"><Save />保存</button>
      </template>
    </Modal>
  </div>
</template>
