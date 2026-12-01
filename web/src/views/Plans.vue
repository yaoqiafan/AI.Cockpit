<script setup lang="ts">
import { Copy, Pencil, Play, Plus, Rocket, Save, Trash2, X, Zap } from 'lucide-vue-next';
import ToolBadge from '../components/ToolBadge.vue';
import { computed, ref, watch } from 'vue';
import type { Plan, ProviderCheck } from '../../../src/shared/types';
import { attempt, del, get, post, put } from '../api';
import CheckResult from '../components/CheckResult.vue';
import LaunchConfirm from '../components/LaunchConfirm.vue';
import Modal from '../components/Modal.vue';
import WorkspaceSelect from '../components/WorkspaceSelect.vue';
import { launchPlan } from '../launch';
import { providerName, proxyLabel, refreshPlans, store, toolName } from '../store';

type Draft = Omit<Plan, 'id' | 'args'> & { id?: string; argsText: string };

const editing = ref<Draft | null>(null);
const toolModels = ref<string[]>([]);

function blank(): Draft {
  return { name: '', toolId: store.tools[0]?.id ?? 'claude-code', proxy: 'auto', argsText: '', options: {} };
}

function edit(p?: Plan) {
  editing.value = p
    ? { ...p, options: { ...(p.options ?? {}) }, argsText: p.args.join(' ') }
    : blank();
}

const tool = computed(() => store.tools.find((t) => t.id === editing.value?.toolId));

/** 只列出与工具协议兼容的模型服务 */
const compatibleProviders = computed(() =>
  store.providers.filter((p) => tool.value?.protocols.some((pr) => p.endpoints[pr])),
);

const provider = computed(() => store.providers.find((p) => p.id === editing.value?.providerId));

const modelOptions = computed(() => {
  const own = provider.value?.models ?? [];
  const pid = provider.value?.opencodeProviderId;
  const fromTool = pid ? toolModels.value.filter((m) => m.startsWith(pid + '/')).map((m) => m.slice(pid.length + 1)) : toolModels.value;
  return Array.from(new Set([...own, ...fromTool]));
});

watch(
  () => editing.value?.toolId,
  async (id) => {
    toolModels.value = [];
    if (!id || !store.tools.find((t) => t.id === id)?.capabilities.models) return;
    toolModels.value = (await attempt(() => get<string[]>(`/tools/${id}/models`))) ?? [];
  },
);

/** 简单的参数切分：支持双引号包裹含空格的参数 */
function splitArgs(s: string): string[] {
  return (s.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"(.*)"$/, '$1'));
}

async function save() {
  const d = editing.value!;
  const body = { ...d, args: splitArgs(d.argsText) };
  const ok = await attempt(() => (d.id ? put(`/plans/${d.id}`, body) : post('/plans', body)), '方案已保存');
  if (ok) {
    editing.value = null;
    await refreshPlans();
  }
}

async function remove(p: Plan) {
  if (!confirm(`删除方案「${p.name}」？`)) return;
  if (await attempt(() => del(`/plans/${p.id}`), '已删除')) await refreshPlans();
}

const testing = ref<string | null>(null);
const testResult = ref<{ plan: Plan; check: ProviderCheck } | null>(null);

/** 用方案的模型验证模型服务的密钥与模型是否可用 */
async function test(p: Plan) {
  testing.value = p.id;
  const r = await attempt(() => post<ProviderCheck>(`/plans/${p.id}/test`));
  testing.value = null;
  if (r) testResult.value = { plan: p, check: r };
}

async function duplicate(p: Plan) {
  const { id: _id, ...rest } = p;
  if (await attempt(() => post('/plans', { ...rest, name: p.name + ' 副本' }), '已复制')) await refreshPlans();
}
</script>

<template>
  <div>
    <div class="mb-4 flex items-center justify-between gap-3">
      <p class="text-ink-2">方案把「工具 + 模型服务 + 模型 + 代理 + 启动参数」打包成一键启动项。</p>
      <button class="btn-primary shrink-0" @click="edit()"><Plus />新建方案</button>
    </div>

    <div class="panel overflow-x-auto">
      <table class="w-full min-w-[640px] text-left text-[0.9375rem]">
        <thead class="border-b border-line text-[0.8125rem] text-ink-3">
          <tr>
            <th class="px-4 py-2.5 font-medium">名称</th>
            <th class="px-4 py-2.5 font-medium">工具</th>
            <th class="px-4 py-2.5 font-medium">模型服务 / 模型</th>
            <th class="px-4 py-2.5 font-medium">代理</th>
            <th class="px-4 py-2.5" />
          </tr>
        </thead>
        <tbody>
          <tr v-if="!store.plans.length">
            <td colspan="5" class="px-4 py-12 text-center text-ink-3"><Rocket class="mx-auto mb-2 size-7!" />暂无方案，点右上角「新建方案」创建</td>
          </tr>
          <tr v-for="p in store.plans" :key="p.id" class="border-b border-line last:border-0 hover:bg-panel-2/50">
            <td class="px-4 py-3 font-medium">{{ p.name }}</td>
            <td class="px-4 py-3">
              <div class="flex items-center gap-2"><ToolBadge :id="p.toolId" :name="toolName(p.toolId)" size="sm" />{{ toolName(p.toolId) }}</div>
            </td>
            <td class="px-4 py-3">
              {{ providerName(p.providerId) }}
              <span v-if="p.model" class="ml-1 font-mono text-[0.8125rem] text-ink-3">{{ p.model }}</span>
            </td>
            <td class="px-4 py-3 text-ink-2">{{ proxyLabel(p.proxy) }}</td>
            <td class="px-4 py-3">
              <div class="flex justify-end gap-1.5">
                <button class="btn-primary btn-sm" @click="launchPlan(p, p.workspace ? undefined : store.lastWorkspace)"><Play />启动</button>
                <button v-if="p.providerId" class="btn btn-sm" :disabled="testing === p.id" @click="test(p)">
                  <Zap :class="testing === p.id && 'animate-pulse'" />{{ testing === p.id ? '测试中' : '测试' }}
                </button>
                <button class="btn btn-sm" @click="edit(p)"><Pencil />编辑</button>
                <button class="btn btn-sm" @click="duplicate(p)"><Copy />复制</button>
                <button class="btn-danger btn-sm" @click="remove(p)"><Trash2 />删除</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Modal v-if="testResult" :title="`测试：${testResult.plan.name}`" @close="testResult = null">
      <p class="mb-2 text-sm text-ink-2">
        模型服务「{{ testResult.check.provider }}」· 模型 <span class="font-mono">{{ testResult.plan.model || '（未指定，用服务的第一个）' }}</span>
      </p>
      <CheckResult :check="testResult.check" />
      <p class="mt-2 text-sm text-ink-3">只验证模型服务本身；opencode 是否认得该模型，启动前的检查会另外提示。</p>
    </Modal>

    <Modal v-if="editing" :title="editing.id ? '编辑方案' : '新建方案'" wide @close="editing = null">
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="sm:col-span-2">
          <label class="label">名称 *</label>
          <input v-model="editing.name" class="input" placeholder="例如：Claude Code + DeepSeek" />
        </div>
        <div>
          <label class="label">工具 *</label>
          <select v-model="editing.toolId" class="input" @change="editing.providerId = undefined">
            <option v-for="t in store.tools" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select>
        </div>
        <div>
          <label class="label">模型服务</label>
          <select v-model="editing.providerId" class="input" :disabled="!!tool && !tool.protocols.length">
            <option :value="undefined">官方账号 / 工具自身配置</option>
            <option v-for="p in compatibleProviders" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <p v-if="tool && !tool.protocols.length" class="mt-1 text-[0.8125rem] text-ink-3">
            {{ tool.name }} 在自身内部管理模型与账号，不接受外部模型服务
          </p>
          <p v-else-if="tool && store.providers.length > compatibleProviders.length" class="mt-1 text-[0.8125rem] text-ink-3">
            已隐藏不提供 {{ tool.protocols.join('/') }} 端点的服务
          </p>
        </div>
        <div>
          <label class="label">模型</label>
          <input v-model="editing.model" class="input font-mono" list="plan-models" placeholder="留空则用工具默认" />
          <datalist id="plan-models">
            <option v-for="m in modelOptions" :key="m" :value="m" />
          </datalist>
        </div>
        <div v-if="editing.toolId === 'claude-code'">
          <label class="label">小模型（haiku 档，可选）</label>
          <input v-model="editing.smallModel" class="input font-mono" list="plan-models" placeholder="留空与主模型相同" />
        </div>
        <div v-if="editing.toolId === 'claude-code' && editing.providerId">
          <label class="label">上下文窗口（tokens，可选）</label>
          <input
            v-model.number="editing.options!.contextTokens"
            type="number"
            min="8000"
            step="1000"
            class="input font-mono"
            list="ctx-sizes"
            placeholder="留空则 Claude Code 按 100 万估算"
          />
          <datalist id="ctx-sizes">
            <option value="128000" />
            <option value="200000" />
            <option value="256000" />
            <option value="1000000" />
          </datalist>
          <p class="mt-1 text-xs text-ink-3">
            第三方模型名 Claude Code 不认识，会提示「isn't recognized · context assumed to be 1m」并按 100 万估算；
            填写模型真实的上下文大小（见服务商文档），自动压缩才会按时触发。
          </p>
        </div>
        <div>
          <label class="label">代理</label>
          <select v-model="editing.proxy" class="input">
            <option value="auto">自动（按模型服务设置）</option>
            <option value="none">直连</option>
            <option v-for="x in store.proxies" :key="x.id" :value="x.id">{{ x.name }} ({{ x.host }}:{{ x.port }})</option>
          </select>
        </div>
        <div class="sm:col-span-2">
          <label class="label">固定工作目录（可选）</label>
          <WorkspaceSelect v-model="editing.workspace" allow-empty="不固定，使用驾驶舱当前工作区" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">附加启动参数</label>
          <input v-model="editing.argsText" class="input font-mono" placeholder='例如 --verbose' />
        </div>
        <div class="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
          <template v-if="editing.toolId === 'claude-code' || editing.toolId === 'antigravity-cli'">
            <label class="flex items-center gap-2 text-[0.9375rem]">
              <input v-model="editing.options!.skipPermissions" type="checkbox" class="accent-warn" />
              <span>跳过权限确认 <span class="text-warn">(--dangerously-skip-permissions)</span></span>
            </label>
          </template>
          <template v-if="editing.toolId === 'zcode-cli'">
            <label class="flex items-center gap-2 text-[0.9375rem]">
              权限模式
              <select v-model="editing.options!.zcodeMode" class="input w-auto py-1">
                <option :value="undefined">默认</option>
                <option value="build">build</option>
                <option value="edit">edit</option>
                <option value="plan">plan</option>
                <option value="guarded">guarded</option>
                <option value="yolo">yolo（全部自动批准）</option>
              </select>
            </label>
          </template>
          <template v-if="editing.toolId === 'opencode'">
            <label class="flex items-center gap-2 text-[0.9375rem]">
              <input v-model="editing.options!.autoApprove" type="checkbox" class="accent-warn" />
              <span>自动批准权限 (--auto)</span>
            </label>
            <label class="flex items-center gap-2 text-[0.9375rem]" title="注入代理/密钥时默认开启，否则后台服务拿不到这些环境变量">
              <input v-model="editing.options!.standalone" type="checkbox" class="accent-accent" />
              <span>私有服务 (--standalone)</span>
            </label>
          </template>
        </div>
        <p v-if="editing.toolId === 'opencode' && editing.model" class="text-sm text-ink-3 sm:col-span-2">
          opencode 没有 --model 参数，启动时会把模型写入全局 opencode.jsonc（写入前自动备份）。
        </p>
      </div>
      <template #footer>
        <button class="btn" @click="editing = null"><X />取消</button>
        <button class="btn-primary" :disabled="!editing.name.trim()" @click="save"><Save />保存</button>
      </template>
    </Modal>

    <LaunchConfirm />
  </div>
</template>
