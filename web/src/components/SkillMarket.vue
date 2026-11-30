<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowLeft, Download, ExternalLink, Eye, EyeOff, Github, Search, ShieldAlert, Star } from 'lucide-vue-next';
import type { SkillRootView } from '../../../src/shared/types';
import { attempt, get, post, toast } from '../api';
import Modal from './Modal.vue';

interface Repo {
  fullName: string;
  description: string;
  stars: number;
  updatedAt: string;
  url: string;
}
type Source = { type: 'github'; owner: string; repo: string; ref: string } | { type: 'archive'; id: string; url: string };
interface RemoteSkill {
  path: string;
  dirName: string;
  name: string;
  description: string;
  files: number;
  size: number;
}

const props = defineProps<{ roots: SkillRootView[]; installed: string[]; defaultRoot?: string }>();
const emit = defineEmits<{ close: []; installed: [] }>();

const input = ref('');
const loading = ref(false);
const repos = ref<Repo[]>([]);
const repoTitle = ref('');
const browsed = ref<{ source: Source; skills: RemoteSkill[] } | null>(null);
const selected = ref<Set<string>>(new Set());
const preview = ref<Record<string, string>>({});
const rootId = ref(props.defaultRoot ?? props.roots[0]?.id ?? '');
const overwrite = ref(false);
const installing = ref(false);

const OFFICIAL = 'anthropics/skills';

/** owner/repo、URL → 直接打开；其他文字 → 搜索 */
const looksLikeSource = (s: string) => /^https?:\/\//i.test(s) || /^[\w.-]+\/[\w.-]+$/.test(s);

async function search(q: string) {
  loading.value = true;
  browsed.value = null;
  const r = await attempt(() => get<Repo[]>(`/skill-market/search?q=${encodeURIComponent(q)}`));
  if (r) {
    repos.value = r;
    repoTitle.value = q ? `「${q}」的搜索结果` : '热门 Skill 仓库（GitHub · agent-skills 主题）';
  }
  loading.value = false;
}

async function open(target: string) {
  loading.value = true;
  const r = await attempt(() => post<{ source: Source; skills: RemoteSkill[] }>('/skill-market/browse', { input: target }));
  if (r) {
    browsed.value = r;
    selected.value = new Set(r.skills.length === 1 ? [r.skills[0].path] : []);
    preview.value = {};
    overwrite.value = false;
  }
  loading.value = false;
}

function go() {
  const s = input.value.trim();
  if (s && looksLikeSource(s)) void open(s);
  else void search(s);
}

const isInstalled = (s: RemoteSkill) => props.installed.includes(s.dirName.toLowerCase()) || props.installed.includes(s.name.toLowerCase());
const selectedInstalled = computed(() => browsed.value?.skills.filter((s) => selected.value.has(s.path) && isInstalled(s)) ?? []);
const allSelected = computed(() => !!browsed.value?.skills.length && browsed.value.skills.every((s) => selected.value.has(s.path)));

function toggle(p: string) {
  const s = new Set(selected.value);
  if (s.has(p)) s.delete(p);
  else s.add(p);
  selected.value = s;
}
function toggleAll() {
  selected.value = allSelected.value ? new Set() : new Set(browsed.value!.skills.map((s) => s.path));
}

async function togglePreview(s: RemoteSkill) {
  if (preview.value[s.path] !== undefined) {
    const { [s.path]: _, ...rest } = preview.value;
    preview.value = rest;
    return;
  }
  preview.value = { ...preview.value, [s.path]: '加载中…' };
  const r = await attempt(() => post<{ text: string }>('/skill-market/doc', { source: browsed.value!.source, path: s.path }));
  preview.value = { ...preview.value, [s.path]: r?.text ?? '（读取失败）' };
}

async function install() {
  if (!browsed.value || !selected.value.size) return;
  if (selectedInstalled.value.length && !overwrite.value) {
    toast(`${selectedInstalled.value.map((s) => s.name).join('、')} 已安装；如需更新，请勾选「覆盖同名（旧版本会备份）」`, 'err', 7000);
    return;
  }
  installing.value = true;
  const r = await attempt(() =>
    post<Array<{ path: string; backup?: string }>>('/skill-market/install', {
      source: browsed.value!.source,
      paths: [...selected.value],
      rootId: rootId.value,
      overwrite: overwrite.value,
    }),
  );
  installing.value = false;
  if (r) {
    toast(`已安装 ${r.length} 个 Skill 到 ${props.roots.find((x) => x.id === rootId.value)?.label}${r.some((x) => x.backup) ? '（旧版本已备份）' : ''}`);
    emit('installed');
    emit('close');
  }
}

const sourceLabel = computed(() => {
  const s = browsed.value?.source;
  if (!s) return '';
  return s.type === 'github' ? `${s.owner}/${s.repo}@${s.ref}` : s.url;
});
const sourceUrl = computed(() => {
  const s = browsed.value?.source;
  if (!s) return '';
  return s.type === 'github' ? `https://github.com/${s.owner}/${s.repo}/tree/${s.ref}` : s.url;
});

const fmtKB = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtStars = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

onMounted(() => search(''));
</script>

<template>
  <Modal title="联网安装 Skill" wide @close="emit('close')">
    <form class="flex gap-2" @submit.prevent="go">
      <div class="relative flex-1">
        <Search class="pointer-events-none absolute top-1/2 left-3 size-4! -translate-y-1/2 text-ink-3" />
        <input v-model="input" class="input pl-9" placeholder="搜索关键词，或粘贴 GitHub 地址 / owner/repo / .zip 压缩包链接" autofocus />
      </div>
      <button class="btn-primary" :disabled="loading">{{ input.trim() && looksLikeSource(input.trim()) ? '打开' : '搜索' }}</button>
    </form>

    <div class="mt-3 flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-sm text-ink-2">
      <ShieldAlert class="mt-0.5 shrink-0 text-warn" />
      <span>Skill 可能附带脚本，编程助手会按 SKILL.md 的指示运行它们。请只安装来源可信的 Skill，安装前可先「预览」。</span>
    </div>

    <div v-if="loading" class="flex items-center gap-3 py-10 font-mono text-ink-3">
      <span class="size-4 animate-spin rounded-full border-2 border-line-2 border-t-accent" />加载中…
    </div>

    <!-- 仓库列表 -->
    <template v-else-if="!browsed">
      <div class="mt-4 mb-2 text-sm text-ink-3">{{ repoTitle }}</div>
      <button
        v-if="!repos.some((r) => r.fullName === OFFICIAL)"
        class="mb-2 flex w-full items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2.5 text-left hover:border-accent/60"
        @click="open(OFFICIAL)"
      >
        <Github class="shrink-0 text-accent" />
        <span class="font-semibold">{{ OFFICIAL }}</span><span class="tag border-accent/40 text-accent">官方</span>
        <span class="truncate text-sm text-ink-3">Anthropic 官方 Skill 合集</span>
      </button>
      <div class="max-h-[50vh] space-y-1.5 overflow-y-auto pr-1">
        <button
          v-for="r in repos"
          :key="r.fullName"
          class="flex w-full items-start gap-3 rounded-lg border border-line px-3 py-2.5 text-left transition-colors hover:border-accent/50 hover:bg-panel-2/50"
          @click="open(r.fullName)"
        >
          <Github class="mt-0.5 shrink-0 text-ink-3" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate font-semibold">{{ r.fullName }}</span>
              <span v-if="r.fullName === OFFICIAL" class="tag border-accent/40 text-accent">官方</span>
            </div>
            <p class="mt-0.5 line-clamp-2 text-sm text-ink-3">{{ r.description || '（无描述）' }}</p>
          </div>
          <div class="shrink-0 text-right text-sm text-ink-3">
            <div class="flex items-center justify-end gap-1"><Star class="size-3.5! text-amber-300" />{{ fmtStars(r.stars) }}</div>
            <div class="text-xs">{{ r.updatedAt.slice(0, 10) }}</div>
          </div>
        </button>
        <p v-if="!repos.length" class="py-6 text-center text-ink-3">没有结果，换个关键词试试。</p>
      </div>
    </template>

    <!-- 仓库内的 Skill -->
    <template v-else>
      <div class="mt-4 mb-2 flex flex-wrap items-center gap-2">
        <button class="btn btn-sm" @click="browsed = null"><ArrowLeft />返回</button>
        <span class="min-w-0 truncate font-mono text-sm text-ink-2" :title="sourceLabel">{{ sourceLabel }}</span>
        <a :href="sourceUrl" target="_blank" rel="noopener" class="text-ink-3 hover:text-accent" title="在浏览器中查看"><ExternalLink class="size-4!" /></a>
        <span class="ml-auto text-sm text-ink-3">共 {{ browsed.skills.length }} 个</span>
        <button v-if="browsed.skills.length > 1" class="btn btn-sm" @click="toggleAll">{{ allSelected ? '全不选' : '全选' }}</button>
      </div>
      <div class="max-h-[46vh] space-y-1.5 overflow-y-auto pr-1">
        <div
          v-for="s in browsed.skills"
          :key="s.path"
          class="rounded-lg border px-3 py-2.5 transition-colors"
          :class="selected.has(s.path) ? 'border-accent/50 bg-accent/5' : 'border-line'"
        >
          <div class="flex items-start gap-3">
            <input type="checkbox" class="mt-1.5 accent-cyan-400" :checked="selected.has(s.path)" @change="toggle(s.path)" />
            <div class="min-w-0 flex-1 cursor-pointer" @click="toggle(s.path)">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-semibold">{{ s.name }}</span>
                <span v-if="isInstalled(s)" class="tag border-ok/40 text-ok">已安装</span>
                <span class="text-xs text-ink-3">{{ s.files }} 个文件 · {{ fmtKB(s.size) }}</span>
              </div>
              <p class="mt-0.5 line-clamp-2 text-sm text-ink-3">{{ s.description || '（无描述）' }}</p>
            </div>
            <button class="btn-ghost btn-sm shrink-0" @click="togglePreview(s)">
              <component :is="preview[s.path] !== undefined ? EyeOff : Eye" />预览
            </button>
          </div>
          <pre
            v-if="preview[s.path] !== undefined"
            class="mt-2 max-h-72 overflow-auto rounded-lg border border-line bg-black/40 p-3 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-ink-2"
          >{{ preview[s.path] }}</pre>
        </div>
      </div>
    </template>

    <template v-if="browsed" #footer>
      <div class="mr-auto flex flex-wrap items-center gap-3">
        <label class="flex items-center gap-2 text-sm text-ink-2">
          安装到
          <select v-model="rootId" class="input w-auto py-1!">
            <option v-for="r in roots" :key="r.id" :value="r.id">{{ r.label }}（{{ r.tools.map((t) => t.name).join('、') }}）</option>
          </select>
        </label>
        <label v-if="selectedInstalled.length" class="flex cursor-pointer items-center gap-1.5 text-sm text-ink-2">
          <input v-model="overwrite" type="checkbox" class="accent-cyan-400" />覆盖同名（旧版本会备份）
        </label>
      </div>
      <button class="btn-primary" :disabled="!selected.size || installing" @click="install">
        <Download />{{ installing ? '安装中…' : `安装选中（${selected.size}）` }}
      </button>
    </template>
  </Modal>
</template>
