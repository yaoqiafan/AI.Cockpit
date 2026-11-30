<script setup lang="ts">
import { Eraser, History, RefreshCw, RotateCcw, Trash2, X } from 'lucide-vue-next';
import ToolBadge from '../components/ToolBadge.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { SessionInfo } from '../../../src/shared/types';
import { attempt, del, fmtSize, fmtTime, get, post, toast } from '../api';
import LaunchConfirm from '../components/LaunchConfirm.vue';
import Modal from '../components/Modal.vue';
import WorkspaceSelect from '../components/WorkspaceSelect.vue';
import { launchPlan, launchTool } from '../launch';
import { refreshTools, store, toolName } from '../store';

type Row = SessionInfo & { toolId: string };

const route = useRoute();
const router = useRouter();

const sessionTools = computed(() => store.tools.filter((t) => t.capabilities.sessions));
const toolFilter = ref<string>(typeof route.query.tool === 'string' ? route.query.tool : '');
const cwd = ref<string | undefined>(undefined);
const keyword = ref('');
const rows = ref<Row[]>([]);
const loading = ref(false);
const errors = ref<string[]>([]);
const selected = ref(new Set<string>());

/** 每个工具恢复会话时使用的方案（空 = 工具默认配置） */
const resumePlan = ref<Record<string, string | undefined>>({});

const keyOf = (r: Row) => `${r.toolId}:${r.id}`;
/** 该会话所属工具是否支持删除 */
const deletable = (r: Row) => !!store.tools.find((t) => t.id === r.toolId)?.capabilities.sessionDelete;
const deletableFiltered = computed(() => filtered.value.filter(deletable));
const readonlyTools = computed(() => sessionTools.value.filter((t) => !t.capabilities.sessionDelete));

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  return rows.value.filter(
    (r) => (!toolFilter.value || r.toolId === toolFilter.value) && (!k || r.title.toLowerCase().includes(k) || r.cwd?.toLowerCase().includes(k)),
  );
});

const countBy = computed(() => {
  const m: Record<string, number> = {};
  for (const r of rows.value) m[r.toolId] = (m[r.toolId] ?? 0) + 1;
  return m;
});

const allChecked = computed(() => deletableFiltered.value.length > 0 && deletableFiltered.value.every((r) => selected.value.has(keyOf(r))));

function toggleAll() {
  const s = new Set(selected.value);
  if (allChecked.value) deletableFiltered.value.forEach((r) => s.delete(keyOf(r)));
  else deletableFiltered.value.forEach((r) => s.add(keyOf(r)));
  selected.value = s;
}

function toggle(r: Row) {
  const s = new Set(selected.value);
  if (s.has(keyOf(r))) s.delete(keyOf(r));
  else s.add(keyOf(r));
  selected.value = s;
}

async function load() {
  loading.value = true;
  errors.value = [];
  selected.value = new Set();
  const q = cwd.value ? `?cwd=${encodeURIComponent(cwd.value)}` : '';
  const targets = toolFilter.value ? sessionTools.value.filter((t) => t.id === toolFilter.value) : sessionTools.value;
  const results = await Promise.all(
    targets.map(async (t) => {
      try {
        const list = await get<SessionInfo[]>(`/tools/${t.id}/sessions${q}`);
        return list.map((s) => ({ ...s, toolId: t.id }));
      } catch (e) {
        errors.value.push(`${t.name}: ${(e as Error).message}`);
        return [];
      }
    }),
  );
  rows.value = results.flat().sort((a, b) => b.updated - a.updated);
  loading.value = false;
}

async function resume(r: Row) {
  const plan = store.plans.find((p) => p.id === resumePlan.value[r.toolId]);
  if (plan) await launchPlan(plan, r.cwd, { resumeId: r.id });
  else await launchTool(r.toolId, r.cwd, { resumeId: r.id });
}

async function removeOne(r: Row) {
  if (!confirm(`删除会话「${r.title}」？此操作不可撤销。`)) return;
  const q = r.cwd ? `?cwd=${encodeURIComponent(r.cwd)}` : '';
  if (await attempt(() => del(`/tools/${r.toolId}/sessions/${r.id}${q}`), '已删除')) {
    rows.value = rows.value.filter((x) => keyOf(x) !== keyOf(r));
  }
}

/** 按工具分组批量删除 */
async function removeRows(list: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const r of list) groups.set(r.toolId, [...(groups.get(r.toolId) ?? []), r]);
  let ok = 0;
  let fail = 0;
  for (const [toolId, items] of groups) {
    const res = await attempt(() =>
      post<{ ok: number; failed: Array<{ id: string }> }>(`/tools/${toolId}/sessions/delete-batch`, {
        items: items.map((i) => ({ id: i.id, cwd: i.cwd })),
      }),
    );
    if (!res) {
      fail += items.length;
      continue;
    }
    ok += res.ok;
    fail += res.failed.length;
    const failedIds = new Set(res.failed.map((f) => f.id));
    const removed = new Set(items.filter((i) => !failedIds.has(i.id)).map(keyOf));
    rows.value = rows.value.filter((x) => !removed.has(keyOf(x)));
  }
  selected.value = new Set();
  toast(fail ? `已删除 ${ok} 条，${fail} 条失败` : `已删除 ${ok} 条`, fail ? 'err' : 'ok');
}

async function removeSelected() {
  const list = filtered.value.filter((r) => selected.value.has(keyOf(r)));
  if (!list.length) return;
  if (!confirm(`删除选中的 ${list.length} 条会话？此操作不可撤销。`)) return;
  await removeRows(list);
}

// ---- 清理旧会话 ----
const cleanOpen = ref(false);
const cleanDays = ref(30);
const cleaning = ref(false);
const cleanTargets = computed(() => {
  const cut = Date.now() - cleanDays.value * 86_400_000;
  return deletableFiltered.value.filter((r) => r.updated < cut);
});

async function doClean() {
  cleaning.value = true;
  await removeRows(cleanTargets.value);
  cleaning.value = false;
  cleanOpen.value = false;
}

watch(toolFilter, (v) => {
  router.replace({ query: v ? { tool: v } : {} });
  load();
});

onMounted(async () => {
  if (!store.toolsDetected) await attempt(() => refreshTools(false));
  load();
});
</script>

<template>
  <div class="space-y-4">
    <!-- 筛选 -->
    <div class="panel flex flex-wrap items-end gap-3 p-4">
      <div class="w-44">
        <label class="label">工具</label>
        <select v-model="toolFilter" class="input">
          <option value="">全部工具</option>
          <option v-for="t in sessionTools" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
      </div>
      <div class="min-w-60 flex-1">
        <label class="label">工作区</label>
        <WorkspaceSelect v-model="cwd" allow-empty="全部目录" @update:model-value="load" />
      </div>
      <div class="w-60">
        <label class="label">关键词</label>
        <input v-model="keyword" class="input" placeholder="标题或目录" />
      </div>
      <button class="btn" :disabled="loading" @click="load"><RefreshCw :class="loading && 'animate-spin'" />{{ loading ? '加载中…' : '刷新' }}</button>
    </div>

    <!-- 恢复方式 -->
    <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
      <span class="text-ink-3">恢复时使用：</span>
      <label v-for="t in sessionTools" :key="t.id" class="flex items-center gap-2">
        {{ t.name }}
        <select v-model="resumePlan[t.id]" class="input w-auto py-1">
          <option :value="undefined">工具默认配置</option>
          <option v-for="p in store.plans.filter((x) => x.toolId === t.id)" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
    </div>

    <div v-for="e in errors" :key="e" class="text-sm text-bad">{{ e }}</div>
    <p v-if="readonlyTools.length" class="text-sm text-ink-3">
      {{ readonlyTools.map((t) => t.name).join("、") }} 的会话为只读：可浏览和恢复，删除请在该工具内进行。
    </p>

    <!-- 工具栏 -->
    <div class="flex flex-wrap items-center gap-3">
      <label class="flex items-center gap-2 text-sm">
        <input type="checkbox" :checked="allChecked" @change="toggleAll" />
        全选
      </label>
      <span class="text-sm text-ink-3">
        共 {{ filtered.length }} 条
        <template v-if="!toolFilter && rows.length">
          （<span v-for="(n, id, i) in countBy" :key="id">{{ i ? '，' : '' }}{{ toolName(String(id)) }} {{ n }}</span>）
        </template>
        <template v-if="selected.size"> · 已选 {{ selected.size }}</template>
      </span>
      <div class="ml-auto flex gap-2">
        <button class="btn-danger" :disabled="!selected.size" @click="removeSelected"><Trash2 />删除所选</button>
        <button class="btn" :disabled="!filtered.length" @click="cleanOpen = true"><Eraser />清理旧会话…</button>
      </div>
    </div>

    <!-- 列表 -->
    <div class="panel divide-y divide-line">
      <div v-if="!filtered.length" class="flex flex-col items-center p-12 text-center text-ink-3">
        <History class="mb-2 size-8!" />{{ loading ? '加载中…' : '没有会话' }}</div>
      <div
        v-for="r in filtered"
        :key="keyOf(r)"
        class="flex items-center gap-3 px-4 py-3 hover:bg-panel-2/50"
        :class="selected.has(keyOf(r)) && 'bg-accent/5'"
      >
        <input type="checkbox" :checked="selected.has(keyOf(r))" :disabled="!deletable(r)" :title="deletable(r) ? '' : '该工具不支持在外部删除会话'" @change="toggle(r)" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <ToolBadge :id="r.toolId" :name="toolName(r.toolId)" size="sm" />
            <span class="truncate" :title="r.title">{{ r.title }}</span>
          </div>
          <div class="mt-0.5 truncate font-mono text-[0.8125rem] text-ink-3" :title="r.cwd">
            {{ fmtTime(r.updated) }}<span v-if="r.size"> · {{ fmtSize(r.size) }}</span> · {{ r.cwd ?? '未知目录' }}
          </div>
        </div>
        <div class="flex shrink-0 gap-1.5">
          <button class="btn-primary btn-sm" :disabled="!r.cwd" @click="resume(r)"><RotateCcw />恢复</button>
          <button v-if="deletable(r)" class="btn-danger btn-sm" @click="removeOne(r)"><Trash2 />删除</button>
          <span v-else class="tag border-line-2 text-ink-3" title="该工具没有公开的删除接口，请在工具内删除">只读</span>
        </div>
      </div>
    </div>

    <Modal v-if="cleanOpen" title="清理旧会话" @close="cleanOpen = false">
      <div class="flex items-center gap-2">
        删除最后更新于
        <input v-model.number="cleanDays" type="number" min="1" class="input w-24 text-center font-mono" />
        天之前的会话
      </div>
      <p class="mt-3 text-sm text-ink-2">
        范围：当前筛选结果（{{ toolFilter ? toolName(toolFilter) : '全部工具' }}{{ cwd ? ' · ' + cwd : '' }}{{ keyword ? ' · 含「' + keyword + '」' : '' }}）
      </p>
      <p class="mt-1 text-sm" :class="cleanTargets.length ? 'text-warn' : 'text-ink-3'">
        将删除 {{ cleanTargets.length }} 条，此操作不可撤销。
      </p>
      <template #footer>
        <button class="btn" @click="cleanOpen = false"><X />取消</button>
        <button class="btn-danger" :disabled="!cleanTargets.length || cleaning" @click="doClean">
          {{ cleaning ? '清理中…' : `删除 ${cleanTargets.length} 条` }}
        </button>
      </template>
    </Modal>

    <LaunchConfirm />
  </div>
</template>
