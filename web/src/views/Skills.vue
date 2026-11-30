<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  CheckCircle2,
  CloudDownload,
  Download,
  Github,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderPlus,
  Link2,
  Link2Off,
  Lock,
  LogIn,
  Puzzle,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  TriangleAlert,
  UserRound,
} from 'lucide-vue-next';
import type { SkillCliView, SkillLocation, SkillRootView, SkillView } from '../../../src/shared/types';
import { attempt, get, post, toast } from '../api';
import EmptyState from '../components/EmptyState.vue';
import Modal from '../components/Modal.vue';
import SkillMarket from '../components/SkillMarket.vue';
import ToolBadge from '../components/ToolBadge.vue';
import { toolName } from '../store';

const roots = ref<SkillRootView[]>([]);
const skills = ref<SkillView[]>([]);
const clis = ref<SkillCliView[]>([]);
const loading = ref(false);
const cliLoading = ref(false);
const busy = ref<string | null>(null);
const query = ref('');
const showManaged = ref(false);

const detail = ref<SkillView | null>(null);
const doc = ref<{ path: string; text: string } | null>(null);
const confirmRemove = ref<SkillView | null>(null);
const importOpen = ref(false);
const marketOpen = ref(false);
/** 已安装的 Skill（名称与目录名，小写），供联网安装标记「已安装」 */
const installedNames = computed(() =>
  skills.value.flatMap((s) => [s.name.toLowerCase(), ...s.locations.map((l) => (l.path.split(/[\\/]/).pop() ?? '').toLowerCase())]),
);

/** 联网安装的 GitHub Skill：按记录的来源重新下载并覆盖（旧版本备份） */
async function update(s: SkillView) {
  const o = s.origin;
  if (o?.type !== 'github' || !o.repo || !o.ref) return;
  const [owner, repo] = o.repo.split('/');
  const origin = s.locations.find((l) => !l.link && !l.managed);
  if (!origin) return;
  busy.value = `update:${s.key}`;
  const r = await attempt(() =>
    post('/skill-market/install', { source: { type: 'github', owner, repo, ref: o.ref }, paths: [o.path ?? ''], rootId: origin.rootId, overwrite: true }),
  );
  busy.value = null;
  if (r) {
    toast(`${s.name} 已更新到 ${o.repo}@${o.ref} 的最新版本（旧版本已备份）`);
    await load();
  }
}
const importing = ref(false);
const importRoot = ref('');

async function load() {
  loading.value = true;
  const r = await attempt(() => get<{ roots: SkillRootView[]; skills: SkillView[] }>('/skills'));
  if (r) {
    roots.value = r.roots;
    skills.value = r.skills;
    if (!importRoot.value) importRoot.value = r.roots.find((x) => x.exists)?.id ?? r.roots[0]?.id ?? '';
  }
  loading.value = false;
}

async function loadClis() {
  cliLoading.value = true;
  const r = await attempt(() => get<SkillCliView[]>('/skill-clis'));
  if (r) clis.value = r;
  cliLoading.value = false;
}

const managedCount = computed(() => skills.value.filter(isManaged).length);
function isManaged(s: SkillView) {
  return s.locations.every((l) => l.managed || l.link);
}

const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return skills.value.filter((s) => {
    if (!showManaged.value && isManaged(s) && !q) return false;
    return !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q);
  });
});

const locIn = (s: SkillView, rootId: string): SkillLocation | undefined => s.locations.find((l) => l.rootId === rootId);

async function share(s: SkillView, root: SkillRootView) {
  busy.value = `${s.key}:${root.id}`;
  const ok = await attempt(() => post(`/skills/${s.key}/share`, { rootId: root.id }), `已共享到 ${root.label}`);
  busy.value = null;
  if (ok) await load();
}

async function unshare(s: SkillView, l: SkillLocation) {
  busy.value = `${s.key}:${l.rootId}`;
  const ok = await attempt(() => post('/skills/unshare', { path: l.path }), '已取消共享');
  busy.value = null;
  if (ok) await load();
}

async function remove() {
  const s = confirmRemove.value!;
  confirmRemove.value = null;
  const r = await attempt(() => post<{ backup: string }>(`/skills/${s.key}/remove`));
  if (r) {
    toast(`已移除，原目录已备份到 ${r.backup}`, 'ok', 8000);
    detail.value = null;
    await load();
  }
}

async function openDetail(s: SkillView) {
  detail.value = s;
  doc.value = null;
  const r = await attempt(() => get<{ path: string; text: string }>(`/skills/${s.key}/doc`));
  if (r && detail.value?.key === s.key) doc.value = r;
}

async function doImport() {
  importing.value = true;
  const r = await attempt(() => post<{ path?: string; cancelled?: boolean }>('/skills/import', { rootId: importRoot.value }));
  importing.value = false;
  if (r?.path) {
    toast(`已导入到 ${r.path}`);
    await load();
  }
}

async function cliAction(c: SkillCliView, action: 'install' | 'login') {
  const ok = await attempt(() => post(`/skill-clis/${c.id}/${action}`));
  if (ok) toast(action === 'install' ? '已在新窗口中运行安装程序，完成后点「刷新」' : '已在新窗口中发起登录，请在浏览器里完成授权，完成后点「刷新」', 'info', 8000);
}

const cliOf = (id?: string) => clis.value.find((c) => c.id === id);

onMounted(() => {
  void load();
  void loadClis();
});
</script>

<template>
  <div class="space-y-6">
    <p class="text-ink-2">
      Skill 是一个带 <code class="font-mono text-accent">SKILL.md</code> 的文件夹，各工具从各自的目录读取。「共享」会在目标目录建一个指向原文件夹的联接，原 Skill 更新后所有工具同步生效，不会复制出多份。
    </p>

    <!-- 配套工具 -->
    <section v-if="clis.length">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="sec-title"><Puzzle />配套工具</h2>
        <button class="btn btn-sm" :disabled="cliLoading" @click="loadClis"><RefreshCw :class="cliLoading && 'animate-spin'" />刷新</button>
      </div>
      <div class="grid gap-3 md:grid-cols-2">
        <div v-for="c in clis" :key="c.id" class="panel p-4">
          <div class="flex items-start gap-3">
            <ToolBadge :id="'skill-' + c.id" :name="c.name" />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2 font-semibold">
                {{ c.name }}
                <span v-if="c.installed" class="tag border-ok/40 text-ok">{{ c.version ? 'v' + c.version : '已安装' }}</span>
                <span v-else class="tag border-line-2 text-ink-3">未安装</span>
                <a v-if="c.homepage" :href="c.homepage" target="_blank" rel="noopener" class="text-ink-3 hover:text-accent" title="官网"><ExternalLink class="size-4!" /></a>
              </div>
              <p class="mt-1 text-sm text-ink-3">{{ c.description }}</p>
            </div>
          </div>
          <div v-if="c.installed" class="mt-3 space-y-1.5 text-sm">
            <div v-if="c.path" class="truncate font-mono text-[0.8125rem] text-ink-3" :title="c.path">{{ c.path }}</div>
            <div v-if="c.account" class="flex items-center gap-2">
              <UserRound class="size-4! shrink-0" :class="c.account.loggedIn ? 'text-ok' : 'text-ink-3'" />
              <span v-if="c.account.loggedIn"><b>{{ c.account.name }}</b><span class="text-ink-3"> · {{ c.account.detail }}</span></span>
              <span v-else class="text-warn">{{ c.account.detail || '未登录' }}</span>
            </div>
            <div v-if="c.error" class="text-bad">{{ c.error }}</div>
          </div>
          <div class="mt-4 flex flex-wrap gap-2">
            <button class="btn btn-sm" @click="cliAction(c, 'install')"><Download />{{ c.installed ? '升级' : '安装' }}</button>
            <button v-if="c.installed" class="btn btn-sm" :class="c.account && !c.account.loggedIn && 'btn-primary'" @click="cliAction(c, 'login')">
              <LogIn />登录
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Skill 列表 -->
    <section>
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <h2 class="sec-title mr-auto"><Share2 />Skill 与可见范围</h2>
        <div class="relative">
          <Search class="pointer-events-none absolute top-1/2 left-2.5 size-4! -translate-y-1/2 text-ink-3" />
          <input v-model="query" class="input w-52 pl-8" placeholder="搜索名称或描述" />
        </div>
        <label v-if="managedCount" class="flex cursor-pointer items-center gap-1.5 text-sm text-ink-2" title="例如 Claude 云端同步的 Skill">
          <input v-model="showManaged" type="checkbox" class="accent-cyan-400" />显示托管的 {{ managedCount }} 个
        </label>
        <button class="btn-primary btn-sm" @click="marketOpen = true"><CloudDownload />联网安装</button>
        <button class="btn btn-sm" :disabled="importing" @click="importOpen = true"><FolderPlus />{{ importing ? '导入中…' : '导入' }}</button>
        <button class="btn btn-sm" :disabled="loading" @click="load"><RefreshCw :class="loading && 'animate-spin'" />刷新</button>
      </div>

      <div class="panel overflow-x-auto">
        <table class="w-full min-w-[760px] text-left">
          <thead>
            <tr class="border-b border-line text-sm">
              <th class="px-4 py-3 font-medium text-ink-3">Skill</th>
              <th v-for="r in roots" :key="r.id" class="px-3 py-3 align-bottom font-normal">
                <div class="font-mono text-[0.8125rem] text-ink-2" :title="r.path">{{ r.label }}</div>
                <div class="mt-0.5 text-xs text-ink-3" :title="r.tools.map((t) => `${t.name}：${t.source ?? ''}`).join('\n')">
                  {{ r.tools.map((t) => t.name).join('、') }}<span v-if="!r.exists" class="text-ink-3/70">（尚未创建）</span>
                </div>
              </th>
              <th class="px-3 py-3 text-sm font-medium text-ink-3">可用工具</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in shown" :key="s.key" class="border-b border-line/60 last:border-0 hover:bg-panel-2/40">
              <td class="max-w-80 px-4 py-3">
                <button class="text-left font-semibold hover:text-accent" @click="openDetail(s)">{{ s.name }}</button>
                <span v-if="s.cliId" class="tag ml-2 border-accent/30 text-accent">{{ cliOf(s.cliId)?.name ?? s.cliId }}</span>
                <p class="mt-0.5 line-clamp-2 text-sm text-ink-3" :title="s.description">{{ s.description || '（无描述）' }}</p>
                <div v-if="s.origin" class="mt-1 flex items-center gap-2 text-xs text-ink-3">
                  <Github class="size-3.5!" />
                  <span class="truncate" :title="s.origin.url ?? `${s.origin.repo}/${s.origin.path ?? ''}@${s.origin.ref}`">
                    {{ s.origin.type === 'github' ? s.origin.repo : '压缩包' }} · {{ s.origin.installedAt?.slice(0, 10) }}
                  </span>
                  <button
                    v-if="s.origin.type === 'github'"
                    class="text-accent hover:underline disabled:opacity-50"
                    :disabled="busy === `update:${s.key}`"
                    @click="update(s)"
                  >
                    {{ busy === `update:${s.key}` ? '更新中…' : '更新' }}
                  </button>
                </div>
              </td>
              <td v-for="r in roots" :key="r.id" class="px-3 py-3">
                <template v-if="locIn(s, r.id)">
                  <span v-if="locIn(s, r.id)!.managed" class="tag border-line-2 text-ink-3" :title="`由其他程序管理（${locIn(s, r.id)!.managed}）`">
                    <Lock class="size-3.5!" />托管
                  </span>
                  <span v-else-if="!locIn(s, r.id)!.link" class="tag border-ok/40 text-ok" :title="locIn(s, r.id)!.path"><CheckCircle2 class="size-3.5!" />原目录</span>
                  <span v-else class="inline-flex items-center gap-1">
                    <span
                      class="tag"
                      :class="locIn(s, r.id)!.broken ? 'border-bad/40 text-bad' : 'border-accent/40 text-accent'"
                      :title="`${locIn(s, r.id)!.path} → ${locIn(s, r.id)!.linkTarget ?? ''}`"
                    >
                      <component :is="locIn(s, r.id)!.broken ? TriangleAlert : Link2" class="size-3.5!" />{{ locIn(s, r.id)!.broken ? '链接失效' : '已共享' }}
                    </span>
                    <button
                      class="btn-ghost btn-sm px-1.5!"
                      :disabled="busy === `${s.key}:${r.id}`"
                      title="取消共享（只删除链接）"
                      @click="unshare(s, locIn(s, r.id)!)"
                    >
                      <Link2Off />
                    </button>
                  </span>
                </template>
                <button
                  v-else-if="s.realPath"
                  class="btn btn-sm opacity-70 hover:opacity-100"
                  :disabled="busy === `${s.key}:${r.id}`"
                  :title="`共享到 ${r.label}，让 ${r.tools.map((t) => t.name).join('、')} 可用`"
                  @click="share(s, r)"
                >
                  <Share2 />共享
                </button>
              </td>
              <td class="px-3 py-3">
                <div class="flex flex-wrap gap-1">
                  <span v-for="t in s.visibleTo" :key="t" :title="toolName(t)"><ToolBadge :id="t" :name="toolName(t)" size="sm" /></span>
                  <span v-if="!s.visibleTo.length" class="text-sm text-ink-3">无</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <EmptyState
          v-if="!loading && !shown.length"
          :icon="Puzzle"
          :title="query ? '没有匹配的 Skill' : '还没有 Skill'"
          :desc="query ? '换个关键词试试。' : '点「联网安装」从 GitHub 搜索安装，或「导入」本地文件夹。'"
        />
      </div>
      <p class="mt-2 text-sm text-ink-3">把鼠标悬停在目录名下的工具名称上，可以看到每个目录的依据（实测 / 官方文档）。</p>
    </section>

    <!-- 详情 -->
    <Modal v-if="detail" :title="detail.name" wide @close="detail = null">
      <p class="text-ink-2">{{ detail.description || '（无描述）' }}</p>
      <div class="mt-4 space-y-1.5 text-sm">
        <div v-if="detail.realPath" class="flex gap-2"><span class="w-16 shrink-0 text-ink-3">原目录</span><span class="font-mono break-all">{{ detail.realPath }}</span></div>
        <div v-for="l in detail.locations" :key="l.path" class="flex gap-2">
          <span class="w-16 shrink-0 text-ink-3">{{ l.managed ? '托管' : l.link ? '共享' : '位置' }}</span>
          <span class="font-mono break-all">{{ l.path }}</span>
        </div>
      </div>
      <div class="mt-4 flex items-center gap-2 text-sm text-ink-3"><FileText class="size-4!" />SKILL.md</div>
      <pre class="mt-2 max-h-[50vh] overflow-auto rounded-lg border border-line bg-black/40 p-3 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-ink-2">{{ doc ? doc.text : '加载中…' }}</pre>
      <template #footer>
        <button class="btn mr-auto" @click="post(`/skills/${detail!.key}/open`).catch((e) => toast(e.message, 'err'))"><FolderOpen />打开文件夹</button>
        <button v-if="detail.locations.some((l) => !l.link && !l.managed)" class="btn-danger" @click="confirmRemove = detail"><Trash2 />移除</button>
        <button class="btn" @click="detail = null">关闭</button>
      </template>
    </Modal>

    <Modal v-if="confirmRemove" title="移除 Skill" @close="confirmRemove = null">
      <p class="text-ink-2">
        将把 <b class="text-ink">{{ confirmRemove.name }}</b> 的原目录移到 AI Cockpit 的备份目录，并删除所有指向它的共享链接。所有工具都将无法再使用它。
      </p>
      <p class="mt-2 text-sm text-ink-3">如需恢复，可从备份目录 backups\skills 中把文件夹移回原位置。</p>
      <template #footer>
        <button class="btn" @click="confirmRemove = null">取消</button>
        <button class="btn-danger" @click="remove"><Trash2 />移除</button>
      </template>
    </Modal>

    <SkillMarket
      v-if="marketOpen"
      :roots="roots"
      :installed="installedNames"
      :default-root="importRoot"
      @close="marketOpen = false"
      @installed="load"
    />

    <Modal v-if="importOpen" title="导入 Skill" @close="importOpen = false">
      <p class="text-ink-2">选择一个包含 <code class="font-mono text-accent">SKILL.md</code> 的文件夹，复制到下面的目录。之后可以再共享给其他工具。</p>
      <label class="label mt-4">导入到</label>
      <select v-model="importRoot" class="input">
        <option v-for="r in roots" :key="r.id" :value="r.id">{{ r.label }}（{{ r.tools.map((t) => t.name).join('、') }}）</option>
      </select>
      <template #footer>
        <button class="btn" @click="importOpen = false">取消</button>
        <button class="btn-primary" @click="importOpen = false; doImport()"><FolderPlus />选择文件夹…</button>
      </template>
    </Modal>
  </div>
</template>
