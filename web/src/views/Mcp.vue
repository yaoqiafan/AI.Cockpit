<script setup lang="ts">
import { ArrowRightLeft, Plug, Plus, RefreshCw, Save, Trash2, X } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import type { McpEntry, McpServer, McpToolId } from '../../../src/shared/types';
import { attempt, del, get, post, toast } from '../api';
import Modal from '../components/Modal.vue';

const TOOLS: Array<{ id: McpToolId; name: string; where: string }> = [
  { id: 'claude-code', name: 'Claude Code', where: '~/.claude.json（用户级，经 claude mcp 命令写入）' },
  { id: 'opencode', name: 'opencode', where: '~/.config/opencode/opencode.jsonc（写入前自动备份）' },
];

const list = ref<McpEntry[]>([]);
const loading = ref(false);
const busy = ref('');

async function load() {
  loading.value = true;
  const r = await attempt(() => get<McpEntry[]>('/mcp'));
  if (r) list.value = r;
  loading.value = false;
}

function describe(s: McpServer): string {
  if (s.transport === 'stdio') return [s.command, ...(s.args ?? [])].join(' ');
  return `${s.transport.toUpperCase()} ${s.url}`;
}

async function sync(e: McpEntry, from: McpToolId) {
  const to = TOOLS.filter((t) => t.id !== from).map((t) => t.id);
  const toNames = TOOLS.filter((t) => to.includes(t.id)).map((t) => t.name).join('、');
  const fromName = TOOLS.find((t) => t.id === from)!.name;
  const overwrite = to.some((t) => e.tools[t]);
  if (!confirm(`把 ${fromName} 中的「${e.name}」同步到 ${toNames}？${overwrite ? '\n\n目标中已有同名服务，将被覆盖。' : ''}`)) return;
  busy.value = `sync:${e.name}`;
  if (await attempt(() => post(`/mcp/${encodeURIComponent(e.name)}/sync`, { from, to }), `已同步到 ${toNames}`)) await load();
  busy.value = '';
}

async function remove(e: McpEntry, tool: McpToolId) {
  const name = TOOLS.find((t) => t.id === tool)!.name;
  if (!confirm(`从 ${name} 中删除 MCP 服务「${e.name}」？`)) return;
  busy.value = `del:${e.name}:${tool}`;
  if (await attempt(() => del(`/mcp/${tool}/${encodeURIComponent(e.name)}`), '已删除')) await load();
  busy.value = '';
}

// ---------------- 新增 ----------------
interface Draft {
  name: string;
  transport: McpServer['transport'];
  commandLine: string;
  url: string;
  pairsText: string;
  tools: McpToolId[];
}
const draft = ref<Draft | null>(null);

function newDraft() {
  draft.value = { name: '', transport: 'stdio', commandLine: '', url: '', pairsText: '', tools: ['claude-code', 'opencode'] };
}

/** 简单的命令行拆分：支持双引号包裹含空格的参数 */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2]);
  return out;
}

function parsePairs(text: string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.search(/[=:]/);
    if (i > 0) o[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return o;
}

const draftValid = computed(() => {
  const d = draft.value;
  if (!d || !/^[\w.-]{1,64}$/.test(d.name) || !d.tools.length) return false;
  return d.transport === 'stdio' ? !!d.commandLine.trim() : /^https?:\/\/\S+$/.test(d.url.trim());
});

async function saveDraft() {
  const d = draft.value!;
  const pairs = parsePairs(d.pairsText);
  const [command, ...args] = splitArgs(d.commandLine);
  const server: McpServer =
    d.transport === 'stdio' ? { name: d.name, transport: 'stdio', command, args, env: pairs } : { name: d.name, transport: d.transport, url: d.url.trim(), headers: pairs };
  if (await attempt(() => post('/mcp', { server, tools: d.tools }), '已添加')) {
    draft.value = null;
    await load();
  }
}

onMounted(load);
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="text-ink-2">
        MCP 服务为 AI 工具提供额外能力（文件系统、浏览器、数据库…）。这里汇总 Claude Code（用户级）与 opencode 的 MCP 配置，可一键同步到另一个工具。
      </p>
      <div class="flex shrink-0 gap-2">
        <button class="btn" :disabled="loading" @click="load"><RefreshCw :class="loading && 'animate-spin'" />刷新</button>
        <button class="btn-primary" @click="newDraft"><Plus />添加 MCP 服务</button>
      </div>
    </div>

    <div v-if="!list.length && !loading" class="panel flex flex-col items-center p-10 text-center text-ink-3">
      <Plug class="mb-3 size-8!" />
      两个工具中都还没有配置 MCP 服务
    </div>

    <div v-for="e in list" :key="e.name" class="panel p-4">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-semibold">{{ e.name }}</span>
        <span v-if="e.differs" class="tag border-warn/40 text-warn">两边定义不同</span>
      </div>
      <div class="mt-2 grid gap-2 md:grid-cols-2">
        <div v-for="t in TOOLS" :key="t.id" class="rounded border border-line bg-base p-2.5 text-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="font-medium">{{ t.name }}</span>
            <span v-if="!e.tools[t.id]" class="text-ink-3">未配置</span>
            <span v-else-if="e.tools[t.id]!.disabled" class="tag border-line-2 text-ink-3">已禁用</span>
          </div>
          <template v-if="e.tools[t.id]">
            <div class="mt-1 font-mono text-[0.8125rem] break-all text-ink-2">{{ describe(e.tools[t.id]!) }}</div>
            <div v-if="e.tools[t.id]!.env" class="font-mono text-xs text-ink-3">env: {{ Object.keys(e.tools[t.id]!.env!).join(', ') }}</div>
            <div v-if="e.tools[t.id]!.headers" class="font-mono text-xs text-ink-3">headers: {{ Object.keys(e.tools[t.id]!.headers!).join(', ') }}</div>
            <div class="mt-2 flex gap-1.5">
              <button class="btn btn-sm" :disabled="!!busy" @click="sync(e, t.id)"><ArrowRightLeft />同步到另一个工具</button>
              <button class="btn-danger btn-sm" :disabled="!!busy" @click="remove(e, t.id)"><Trash2 />删除</button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <p class="text-sm text-ink-3">
      <span v-for="t in TOOLS" :key="t.id" class="mr-4">{{ t.name }}：<code class="font-mono">{{ t.where }}</code></span>
      环境变量与请求头的值可能含密钥，页面上只显示键名；同步时按原值复制。修改后需重启对应工具生效。
    </p>

    <Modal v-if="draft" title="添加 MCP 服务" wide @close="draft = null">
      <div class="grid gap-4 sm:grid-cols-2">
        <div>
          <label class="label">名称 *</label>
          <input v-model="draft.name" class="input font-mono" placeholder="filesystem" />
        </div>
        <div>
          <label class="label">类型</label>
          <select v-model="draft.transport" class="input">
            <option value="stdio">本地命令（stdio）</option>
            <option value="http">远程（HTTP）</option>
            <option value="sse">远程（SSE）</option>
          </select>
        </div>
        <div v-if="draft.transport === 'stdio'" class="sm:col-span-2">
          <label class="label">命令行 *（含空格的参数用双引号）</label>
          <input v-model="draft.commandLine" class="input font-mono" placeholder="npx -y @modelcontextprotocol/server-filesystem &quot;D:\projects&quot;" />
        </div>
        <div v-else class="sm:col-span-2">
          <label class="label">地址 *</label>
          <input v-model="draft.url" class="input font-mono" placeholder="https://example.com/mcp" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">{{ draft.transport === 'stdio' ? '环境变量' : '请求头' }}（每行一个 KEY=值，可空）</label>
          <textarea v-model="draft.pairsText" rows="3" class="input font-mono" :placeholder="draft.transport === 'stdio' ? 'API_KEY=xxx' : 'Authorization=Bearer xxx'" />
        </div>
        <div class="sm:col-span-2">
          <label class="label">写入到</label>
          <div class="flex gap-4">
            <label v-for="t in TOOLS" :key="t.id" class="flex items-center gap-1.5 text-sm">
              <input v-model="draft.tools" type="checkbox" :value="t.id" class="accent-accent" />{{ t.name }}
            </label>
          </div>
          <p class="mt-1 text-sm text-ink-3">同名服务会被覆盖。</p>
        </div>
      </div>
      <template #footer>
        <button class="btn" @click="draft = null"><X />取消</button>
        <button class="btn-primary" :disabled="!draftValid" @click="saveDraft"><Save />添加</button>
      </template>
    </Modal>
  </div>
</template>
