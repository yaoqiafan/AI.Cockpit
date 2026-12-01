<script setup lang="ts">
import { Pencil, Plus, Save, Server, Trash2, X, Zap } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import type { ProviderCheck, ProviderPreset, ProviderView } from '../../../src/shared/types';
import { attempt, del, get, post, put } from '../api';
import CheckResult from '../components/CheckResult.vue';
import Modal from '../components/Modal.vue';
import { refreshProviders, store } from '../store';

interface Draft {
  id?: string;
  presetId?: string;
  name: string;
  anthropic: string;
  openai: string;
  gemini: string;
  modelsText: string;
  useProxy: boolean;
  opencodeProviderId: string;
  opencodeEnvKey: string;
  notes: string;
  apiKey: string;
  clearKey: boolean;
  apiKeySet: boolean;
  apiKeyHint?: string;
}

const presets = ref<ProviderPreset[]>([]);
const editing = ref<Draft | null>(null);
const choosing = ref(false);
const testing = ref<string | null>(null);
const testResult = ref<Record<string, ProviderCheck>>({});

onMounted(async () => {
  presets.value = (await attempt(() => get<ProviderPreset[]>('/provider-presets'))) ?? [];
});

function fromPreset(p: ProviderPreset) {
  choosing.value = false;
  editing.value = {
    presetId: p.presetId,
    name: p.presetId === 'custom' ? '' : p.name,
    anthropic: p.endpoints.anthropic ?? '',
    openai: p.endpoints.openai ?? '',
    gemini: p.endpoints.gemini ?? '',
    modelsText: p.models.join('\n'),
    useProxy: p.useProxy,
    opencodeProviderId: p.opencodeProviderId ?? '',
    opencodeEnvKey: p.opencodeEnvKey ?? '',
    notes: p.notes ?? '',
    apiKey: '',
    clearKey: false,
    apiKeySet: false,
  };
}

function edit(p: ProviderView) {
  editing.value = {
    id: p.id,
    presetId: p.presetId,
    name: p.name,
    anthropic: p.endpoints.anthropic ?? '',
    openai: p.endpoints.openai ?? '',
    gemini: p.endpoints.gemini ?? '',
    modelsText: p.models.join('\n'),
    useProxy: p.useProxy,
    opencodeProviderId: p.opencodeProviderId ?? '',
    opencodeEnvKey: p.opencodeEnvKey ?? '',
    notes: p.notes ?? '',
    apiKey: '',
    clearKey: false,
    apiKeySet: p.apiKeySet,
    apiKeyHint: p.apiKeyHint,
  };
}

async function save() {
  const d = editing.value!;
  const body: Record<string, unknown> = {
    name: d.name,
    presetId: d.presetId,
    endpoints: { anthropic: d.anthropic, openai: d.openai, gemini: d.gemini },
    models: d.modelsText.split(/[\n,]/),
    useProxy: d.useProxy,
    opencodeProviderId: d.opencodeProviderId,
    opencodeEnvKey: d.opencodeEnvKey,
    notes: d.notes,
  };
  if (d.clearKey) body.apiKey = '';
  else if (d.apiKey.trim()) body.apiKey = d.apiKey.trim();
  const ok = await attempt(() => (d.id ? put(`/providers/${d.id}`, body) : post('/providers', body)), '模型服务已保存');
  if (ok) {
    editing.value = null;
    await refreshProviders();
  }
}

async function remove(p: ProviderView) {
  if (!confirm(`删除模型服务「${p.name}」？`)) return;
  if (await attempt(() => del(`/providers/${p.id}`), '已删除')) await refreshProviders();
}

/** 每个模型服务测试用的模型（默认第一个） */
const testModel = ref<Record<string, string>>({});

async function test(p: ProviderView) {
  testing.value = p.id;
  const model = testModel.value[p.id] || p.models[0];
  const r = await attempt(() => post<ProviderCheck>(`/providers/${p.id}/test`, { model }));
  if (r) testResult.value[p.id] = r;
  testing.value = null;
}
</script>

<template>
  <div>
    <div class="mb-4 flex items-center justify-between gap-3">
      <p class="text-ink-2">模型服务提供 API 端点和密钥，可被多个方案复用。密钥用 Windows DPAPI 加密保存在本机。</p>
      <button class="btn-primary shrink-0" @click="choosing = true"><Plus />添加模型服务</button>
    </div>

    <div v-if="!store.providers.length" class="panel flex flex-col items-center p-10 text-center text-ink-3">
      <Server class="mb-3 size-8!" />
      暂无模型服务。使用 Claude / opencode 官方账号时不需要添加。
    </div>

    <div class="grid gap-3 md:grid-cols-2">
      <div v-for="p in store.providers" :key="p.id" class="panel p-4">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="font-semibold">{{ p.name }}</div>
            <div class="mt-1 flex flex-wrap gap-1.5">
              <span v-if="p.endpoints.anthropic" class="tag border-accent/40 text-accent">Anthropic</span>
              <span v-if="p.endpoints.openai" class="tag border-ok/40 text-ok">OpenAI</span>
              <span v-if="p.endpoints.gemini" class="tag border-indigo-400/40 text-indigo-300">Gemini</span>
              <span class="tag" :class="p.useProxy ? 'border-warn/40 text-warn' : 'border-line-2 text-ink-3'">
                {{ p.useProxy ? '走代理' : '直连' }}
              </span>
              <span class="tag" :class="p.apiKeySet ? 'border-line-2 text-ink-2' : 'border-bad/40 text-bad'">
                {{ p.apiKeySet ? 'Key ' + (p.apiKeyHint ?? '已设置') : '未设置 Key' }}
              </span>
            </div>
          </div>
          <div class="flex shrink-0 gap-1.5">
            <button class="btn btn-sm" :disabled="testing === p.id" @click="test(p)"><Zap :class="testing === p.id && 'animate-pulse'" />{{ testing === p.id ? '测试中' : '测试' }}</button>
            <button class="btn btn-sm" @click="edit(p)"><Pencil />编辑</button>
            <button class="btn-danger btn-sm" @click="remove(p)"><Trash2 />删除</button>
          </div>
        </div>
        <div class="mt-3 space-y-1 font-mono text-[0.8125rem] break-all text-ink-3">
          <div v-for="(url, proto) in p.endpoints" :key="proto">{{ proto }}: {{ url }}</div>
          <div v-if="p.models.length">models: {{ p.models.join(', ') }}</div>
        </div>
        <div v-if="p.models.length > 1" class="mt-2 flex items-center gap-2 text-sm">
          <span class="text-ink-3">测试模型</span>
          <select v-model="testModel[p.id]" class="input w-auto py-1 font-mono text-[0.8125rem]">
            <option value="">{{ p.models[0] }}（默认）</option>
            <option v-for="m in p.models.slice(1)" :key="m" :value="m">{{ m }}</option>
          </select>
        </div>
        <CheckResult v-if="testResult[p.id]" :check="testResult[p.id]" class="mt-3" />
      </div>
    </div>

    <!-- 选择预设 -->
    <Modal v-if="choosing" title="选择模型服务类型" @close="choosing = false">
      <div class="grid gap-2">
        <button
          v-for="p in presets"
          :key="p.presetId"
          class="panel flex flex-col items-start p-3 text-left transition-colors hover:border-accent/60"
          @click="fromPreset(p)"
        >
          <span class="font-semibold">{{ p.name }}</span>
          <span class="mt-0.5 font-mono text-[0.8125rem] text-ink-3">{{ Object.values(p.endpoints).join(' · ') || '手动填写端点' }}</span>
        </button>
      </div>
      <p class="mt-3 text-sm text-ink-3">预设端点与模型名仅作默认值，请以各家官方文档为准。</p>
    </Modal>

    <!-- 编辑 -->
    <Modal v-if="editing" :title="editing.id ? '编辑模型服务' : '添加模型服务'" wide @close="editing = null">
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="sm:col-span-2">
          <label class="label">名称 *</label>
          <input v-model="editing.name" class="input" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">Anthropic 兼容端点（Claude Code）</label>
          <input v-model="editing.anthropic" class="input font-mono" placeholder="https://…/anthropic" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">OpenAI 兼容端点</label>
          <input v-model="editing.openai" class="input font-mono" placeholder="https://…/v1" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">Gemini 兼容端点（Antigravity CLI，API Key 模式）</label>
          <input v-model="editing.gemini" class="input font-mono" placeholder="https://generativelanguage.googleapis.com" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">API Key</label>
          <input
            v-model="editing.apiKey"
            type="password"
            autocomplete="off"
            class="input font-mono"
            :disabled="editing.clearKey"
            :placeholder="editing.apiKeySet ? `已设置 ${editing.apiKeyHint ?? ''}，留空保持不变` : 'sk-…'"
          />
          <label v-if="editing.apiKeySet" class="mt-1.5 flex items-center gap-2 text-sm text-ink-2">
            <input v-model="editing.clearKey" type="checkbox" /> 清除已保存的 Key
          </label>
        </div>
        <div>
          <label class="label">常用模型（每行一个）</label>
          <textarea v-model="editing.modelsText" rows="4" class="input font-mono" />
        </div>
        <div class="space-y-4">
          <label class="flex items-center gap-2 text-[0.9375rem]">
            <input v-model="editing.useProxy" type="checkbox" class="accent-accent" />
            访问该服务需要走代理（国外服务勾选）
          </label>
          <div>
            <label class="label">opencode provider id</label>
            <input v-model="editing.opencodeProviderId" class="input font-mono" placeholder="deepseek / zai-coding-plan" />
          </div>
          <div>
            <label class="label">opencode 密钥环境变量</label>
            <input v-model="editing.opencodeEnvKey" class="input font-mono" placeholder="DEEPSEEK_API_KEY（可空）" />
          </div>
        </div>
        <div class="sm:col-span-2">
          <label class="label">备注</label>
          <input v-model="editing.notes" class="input" />
        </div>
      </div>
      <template #footer>
        <button class="btn" @click="editing = null"><X />取消</button>
        <button class="btn-primary" :disabled="!editing.name.trim()" @click="save"><Save />保存</button>
      </template>
    </Modal>
  </div>
</template>
