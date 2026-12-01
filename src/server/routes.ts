import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { PROTOCOLS, type ClashSettings, type McpServer, type McpToolId, type MigrationBundle, type Plan, type ProviderRecord, type ProxyEntry, type ToolView, type Workspace } from '../shared/types.js';
import {
  DEFAULT_CLASH_SETTINGS,
  applyController,
  backupPath,
  clashGroups,
  clashSettings,
  clashStatus,
  createBackup,
  findVergeExe,
  groupDelay,
  installJob,
  invalidateExeCache,
  listClashBackups,
  restoreClash,
  importSubscription,
  selectProxy,
  setMode,
  startInstall,
} from '../core/clash.js';
import { adapterLoadErrors, allAdapters, getAdapter, loadAdapters } from '../adapters/registry.js';
import { capabilitiesOf } from '../adapters/types.js';
import { listBackups, readBackup, restoreBackup } from '../core/backup.js';
import { clearWhichCache } from '../core/exec.js';
import { ensureDir, exists, newId } from '../core/fsutil.js';
import { APP_DIR, HOME, PLUGIN_DIR } from '../core/paths.js';
import { PROVIDER_PRESETS } from '../core/presets.js';
import { clearLatestCache, isNewer, latestOf, npmLatest } from '../core/versions.js';
import { NPM_MIRRORS, measureRegistry, normalizeRegistry } from '../core/npm-registry.js';
import { checkProvider } from '../core/provider-check.js';
import { runDoctor, runDoctorFix } from '../core/doctor.js';
import { addMcp, listMcp, removeMcp, syncMcp } from '../core/mcp.js';
import { getUsage } from '../core/usage.js';
import { exportBundle, importBundle } from '../core/migrate.js';
import { resolveProxy, testProxy, testUrl } from '../core/proxy.js';
import { mask, protect } from '../core/secrets.js';
import {
  checkLaunch,
  decryptKey,
  findConfigFile,
  httpError,
  launch,
  localInstallCommand,
  statSafe,
  providerView,
  readConfigFile,
  runToolCommand,
  writeConfigFile,
  type LaunchRequest,
} from '../core/services.js';
import { DEFAULT_PORT, loadConfig, updateConfig } from '../core/store.js';
import { openTerminal, pickFile, pickFolder, spawnDetached } from '../core/terminal.js';
import { exeOverride } from '../core/overrides.js';
import { importSkill, listSkills, openSkillFolder, readSkillDoc, removeSkill, shareSkill, unshareSkill } from '../core/skills.js';
import { installSkillCli, loginSkillCli, skillCliStatus } from '../core/skill-cli.js';
import { browse as browseMarket, installSkills, readRemoteDoc, searchRepos, type MarketSource } from '../core/skill-market.js';
import {
  CLI_PATH,
  LOG_FILE,
  autostartStatus,
  readServerFile,
  setAutostart,
  shutdown,
  spawnRestartHelper,
  tailLog,
} from '../core/service.js';

// 版本号唯一来源：package.json（src/server 与 dist/server 到根目录的相对层级相同）
const PKG = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  name: string;
  version: string;
  publishConfig?: { registry?: string };
};
export const APP_VERSION: string = PKG.version;
const APP_NAME = PKG.name;
/** 自更新使用发布时的私服 */
const APP_REGISTRY = PKG.publishConfig?.registry ?? 'https://registry.npmjs.org/';
let selfLatest: { at: number; latest?: string; error?: string } | null = null;

type Body<T> = { Body: T };
type Id = { Params: { id: string } };

function str(v: unknown, field: string, required = true): string {
  if (v === undefined || v === null || v === '') {
    if (required) throw httpError(400, `缺少字段: ${field}`);
    return '';
  }
  if (typeof v !== 'string') throw httpError(400, `字段 ${field} 必须是字符串`);
  return v.trim();
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  // ================= 总览 =================
  app.get('/api/state', async () => {
    const cfg = await loadConfig();
    return {
      version: APP_VERSION,
      appDir: APP_DIR,
      pluginDir: PLUGIN_DIR,
      pluginErrors: adapterLoadErrors(),
      lastWorkspace: cfg.lastWorkspace,
      defaultProxyId: cfg.defaultProxyId,
    };
  });

  // ================= 服务管理 =================
  app.get('/api/server', async () => {
    const info = await readServerFile();
    const mine = info?.pid === process.pid ? info : undefined;
    return {
      pid: process.pid,
      port: mine?.port,
      version: APP_VERSION,
      startedAt: mine?.startedAt,
      uptimeSec: Math.round(process.uptime()),
      mode: mine?.mode ?? 'foreground',
      node: process.execPath,
      nodeVersion: process.version,
      cli: CLI_PATH,
      appDir: APP_DIR,
      logFile: LOG_FILE,
      memoryMB: Math.round(process.memoryUsage().rss / 1048576),
      autostart: await autostartStatus(),
    };
  });

  // ---- 自更新：从发布用的私服查最新版本，在新窗口 npm install -g；postinstall 会自动重启服务 ----
  /** 服务是否从 npm 全局安装目录运行（开发目录运行时升级影响不到当前进程） */
  const globalInstall = /[\\/]node_modules[\\/]aicockpit-go[\\/]/i.test(CLI_PATH);

  /** 私服上本工具的最新版本（缓存 30 分钟，失败 1 分钟） */
  async function getSelfLatest(force = false): Promise<{ latest?: string; error?: string }> {
    const now = Date.now();
    if (force || !selfLatest || now - selfLatest.at > (selfLatest.error ? 60_000 : 30 * 60_000)) {
      try {
        selfLatest = { at: now, latest: await npmLatest(APP_NAME, APP_REGISTRY) };
      } catch (e) {
        selfLatest = { at: now, error: (e as Error).message };
      }
    }
    return selfLatest;
  }

  app.get<{ Querystring: { force?: string } }>('/api/server/latest', async (req) => {
    const s = await getSelfLatest(req.query.force === '1');
    return {
      current: APP_VERSION,
      latest: s.latest,
      error: s.error,
      registry: APP_REGISTRY,
      updateAvailable: isNewer(s.latest, APP_VERSION),
      globalInstall,
    };
  });

  // ================= 用量 =================
  app.get<{ Querystring: { days?: string; force?: string } }>('/api/usage', async (req) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    try {
      return await getUsage(await loadConfig(), days, req.query.force === '1');
    } catch (e) {
      throw httpError(502, (e as Error).message);
    }
  });

  // ================= 环境体检 =================
  app.get('/api/doctor', async (req) =>
    runDoctor({
      cfg: await loadConfig(),
      appVersion: APP_VERSION,
      appRegistry: APP_REGISTRY,
      appPort: req.socket.localPort ?? DEFAULT_PORT,
      selfLatest: () => getSelfLatest(),
    }),
  );
  app.post<{ Params: { id: string } }>('/api/doctor/fix/:id', async (req) => {
    try {
      return { message: await runDoctorFix(req.params.id) };
    } catch (e) {
      throw httpError(400, (e as Error).message);
    }
  });

  app.post<{ Body: { version?: unknown } }>('/api/server/update', async (req) => {
    const v = str(req.body?.version, 'version', false) || 'latest';
    if (!/^(latest|\d+\.\d+\.\d+[\w.-]*)$/.test(v)) throw httpError(400, '版本号格式不正确');
    await openTerminal({
      title: `aicockpit-go 升级到 ${v}`,
      cwd: HOME,
      command: 'npm',
      args: ['install', '-g', `${APP_NAME}@${v}`, '--registry', APP_REGISTRY],
    });
    return { ok: true, globalInstall };
  });

  app.put<{ Body: { enabled?: unknown } }>('/api/server/autostart', async (req) => {
    if (typeof req.body?.enabled !== 'boolean') throw httpError(400, 'enabled 必须是布尔值');
    return setAutostart(req.body.enabled);
  });

  app.get<{ Querystring: { lines?: string } }>('/api/server/log', async (req) => {
    const n = Math.min(2000, Math.max(10, Number(req.query.lines) || 200));
    return { file: LOG_FILE, text: await tailLog(n) };
  });

  // ---- 配置迁移包 ----
  app.post<Body<{ password?: unknown }>>('/api/migrate/export', async (req) => {
    const pw = typeof req.body?.password === 'string' && req.body.password ? req.body.password : undefined;
    if (pw && pw.length < 6) throw httpError(400, '密码至少 6 位');
    return exportBundle(await loadConfig(), APP_VERSION, pw);
  });
  app.post<Body<{ bundle?: MigrationBundle; password?: unknown; overwrite?: unknown }>>('/api/migrate/import', async (req) => {
    if (!req.body?.bundle) throw httpError(400, '缺少迁移包');
    const pw = typeof req.body.password === 'string' && req.body.password ? req.body.password : undefined;
    try {
      return await importBundle(req.body.bundle, pw, req.body.overwrite === true);
    } catch (e) {
      throw httpError(400, (e as Error).message);
    }
  });

  // 先回复再退出，保证请求方收到响应
  app.post('/api/server/stop', async (_req, reply) => {
    reply.raw.once('finish', () => setTimeout(() => void shutdown(), 100));
    return { ok: true };
  });

  app.post('/api/server/restart', async (_req, reply) => {
    const info = await readServerFile();
    spawnRestartHelper(info?.pid === process.pid ? info.port : 0);
    reply.raw.once('finish', () => setTimeout(() => void shutdown(), 100));
    return { ok: true };
  });

  // ================= MCP =================
  const MCP_TOOLS: McpToolId[] = ['claude-code', 'opencode'];
  const mcpTools = (v: unknown): McpToolId[] => (Array.isArray(v) ? v.filter((t): t is McpToolId => MCP_TOOLS.includes(t as McpToolId)) : []);

  app.get('/api/mcp', async () => listMcp());

  app.post<Body<{ server?: McpServer; tools?: unknown }>>('/api/mcp', async (req) => {
    const s = req.body?.server;
    if (!s || typeof s !== 'object') throw httpError(400, '缺少 server');
    const server: McpServer = {
      name: str(s.name, 'name'),
      transport: s.transport === 'http' || s.transport === 'sse' ? s.transport : 'stdio',
      command: typeof s.command === 'string' ? s.command.trim() : undefined,
      args: Array.isArray(s.args) ? s.args.map(String) : [],
      env: s.env && typeof s.env === 'object' ? Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, String(v)])) : undefined,
      url: typeof s.url === 'string' ? s.url.trim() : undefined,
      headers: s.headers && typeof s.headers === 'object' ? Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k, String(v)])) : undefined,
    };
    await addMcp(server, mcpTools(req.body?.tools));
    return { ok: true };
  });

  app.post<{ Params: { name: string }; Body: { from?: unknown; to?: unknown } }>('/api/mcp/:name/sync', async (req) => {
    const from = mcpTools([req.body?.from])[0];
    if (!from) throw httpError(400, 'from 无效');
    await syncMcp(req.params.name, from, mcpTools(req.body?.to));
    return { ok: true };
  });

  app.delete<{ Params: { tool: string; name: string } }>('/api/mcp/:tool/:name', async (req) => {
    const tool = mcpTools([req.params.tool])[0];
    if (!tool) throw httpError(400, '未知工具');
    await removeMcp(req.params.name, tool);
    return { ok: true };
  });

  // ================= 技能（Skills） =================
  app.get('/api/skills', async () => listSkills());

  app.get<{ Params: { key: string } }>('/api/skills/:key/doc', async (req) => readSkillDoc(req.params.key));

  app.post<{ Params: { key: string } }>('/api/skills/:key/open', async (req) => {
    await openSkillFolder(req.params.key);
    return { ok: true };
  });

  app.post<{ Params: { key: string }; Body: { rootId?: unknown } }>('/api/skills/:key/share', async (req) => ({
    path: await shareSkill(req.params.key, str(req.body?.rootId, 'rootId')),
  }));

  app.post<{ Body: { path?: unknown } }>('/api/skills/unshare', async (req) => {
    await unshareSkill(str(req.body?.path, 'path'));
    return { ok: true };
  });

  app.post<{ Params: { key: string } }>('/api/skills/:key/remove', async (req) => ({ backup: await removeSkill(req.params.key) }));

  // 弹出文件夹选择框，把选中的 Skill 复制到指定目录
  app.post<{ Body: { rootId?: unknown } }>('/api/skills/import', async (req) => {
    const rootId = str(req.body?.rootId, 'rootId');
    const src = await pickFolder();
    if (!src) return { cancelled: true };
    return { path: await importSkill(src, rootId) };
  });

  // ---- 联网安装 ----
  const marketSource = (v: unknown): MarketSource => {
    const o = (v ?? {}) as Record<string, unknown>;
    const ok = (x: unknown) => typeof x === 'string' && /^[\w.-]+$/.test(x) && !x.includes('..');
    if (o.type === 'github' && ok(o.owner) && ok(o.repo) && typeof o.ref === 'string' && o.ref && !o.ref.includes('..'))
      return { type: 'github', owner: String(o.owner), repo: String(o.repo), ref: o.ref };
    if (o.type === 'archive' && typeof o.id === 'string' && /^[0-9a-f]{16}$/.test(o.id) && typeof o.url === 'string')
      return { type: 'archive', id: o.id, url: o.url };
    throw httpError(400, '无效的来源');
  };
  const skillPathOf = (v: unknown): string => {
    if (typeof v !== 'string' || v.includes('..') || /^[\\/]|^[a-zA-Z]:/.test(v)) throw httpError(400, '无效的 Skill 路径');
    return v;
  };

  app.get<{ Querystring: { q?: string } }>('/api/skill-market/search', async (req) => searchRepos(req.query.q ?? ''));

  app.post<{ Body: { input?: unknown } }>('/api/skill-market/browse', async (req) => browseMarket(str(req.body?.input, 'input')));

  app.post<{ Body: { source?: unknown; path?: unknown } }>('/api/skill-market/doc', async (req) => ({
    text: await readRemoteDoc(marketSource(req.body?.source), skillPathOf(req.body?.path)),
  }));

  app.post<{ Body: { source?: unknown; paths?: unknown; rootId?: unknown; overwrite?: unknown } }>('/api/skill-market/install', async (req) => {
    const paths = Array.isArray(req.body?.paths) ? req.body.paths.map(skillPathOf) : [];
    return installSkills({ source: marketSource(req.body?.source), paths, rootId: str(req.body?.rootId, 'rootId'), overwrite: req.body?.overwrite === true });
  });

  app.get<{ Querystring: { account?: string } }>('/api/skill-clis', async (req) => skillCliStatus(undefined, req.query.account !== '0'));

  app.post<{ Params: { id: string; action: string } }>('/api/skill-clis/:id/:action', async (req) => {
    if (req.params.action === 'install') await installSkillCli(req.params.id);
    else if (req.params.action === 'login') await loginSkillCli(req.params.id);
    else throw httpError(404, '未知操作');
    return { ok: true };
  });

  // ================= 工具 =================
  app.get<{ Querystring: { detect?: string } }>('/api/tools', async (req) => {
    if (req.query.detect) clearWhichCache();
    return Promise.all(
      allAdapters().map(async ({ adapter: a, builtin }): Promise<ToolView> => {
        const view: ToolView = {
          id: a.id,
          name: a.name,
          kind: a.kind,
          description: a.description,
          homepage: a.homepage,
          protocols: a.protocols,
          capabilities: capabilitiesOf(a),
          builtin,
          command: a.command,
          defaultUseProxy: a.defaultUseProxy ?? true,
          exeOverride: exeOverride(a.id),
          localInstallTypes: a.localInstallTypes ?? [],
        };
        if (req.query.detect) {
          try {
            view.detect = await a.detect();
          } catch (e) {
            view.detect = { installed: false, error: (e as Error).message };
          }
        }
        return view;
      }),
    );
  });

  app.post('/api/tools/reload', async () => {
    await loadAdapters();
    return { ok: true, errors: adapterLoadErrors() };
  });

  // ---- npm 镜像源（经 npm 安装/更新的工具） ----
  app.get('/api/npm-registry', async () => ({ current: (await loadConfig()).npmRegistry ?? '', mirrors: NPM_MIRRORS }));

  app.put<Body<{ url?: unknown }>>('/api/npm-registry', async (req) => {
    let url: string;
    try {
      url = normalizeRegistry(typeof req.body?.url === 'string' ? req.body.url : '');
    } catch (e) {
      throw httpError(400, (e as Error).message);
    }
    await updateConfig((cfg) => {
      if (url) cfg.npmRegistry = url;
      else delete cfg.npmRegistry;
    });
    clearLatestCache();
    return { current: url };
  });

  app.post<Body<{ urls?: unknown }>>('/api/npm-registry/test', async (req) => {
    const cfg = await loadConfig();
    const urls = Array.isArray(req.body?.urls) ? req.body.urls.filter((u): u is string => typeof u === 'string') : NPM_MIRRORS.map((m) => m.url);
    return Promise.all(urls.slice(0, 10).map((u) => measureRegistry(cfg, normalizeRegistry(u))));
  });

  /** 各工具最新版本；updateAvailable 只在最新版本高于已安装版本时为 true */
  app.get<{ Querystring: { force?: string } }>('/api/tools/latest', async (req) => {
    const force = req.query.force === '1';
    const out: Record<string, { latest?: string; error?: string; current?: string; updateAvailable: boolean }> = {};
    await Promise.all(
      allAdapters().map(async ({ adapter: a }) => {
        const info = await latestOf(a, force);
        if (!info) return;
        const det = await a.detect().catch(() => undefined);
        out[a.id] = { latest: info.latest, error: info.error, current: det?.version, updateAvailable: !!det?.installed && isNewer(info.latest, det.version) };
      }),
    );
    return out;
  });

  app.post<{ Params: { id: string; action: string } }>('/api/tools/:id/:action(install|update|login)', async (req) => {
    const a = getAdapter(req.params.id);
    const action = req.params.action;
    const cmd = await (action === 'install' ? a.installCommand?.() : action === 'update' ? a.updateCommand?.() : a.accounts?.loginCommand());
    if (!cmd) throw httpError(400, `${a.name} 不支持该操作`);
    const label = { install: '安装', update: '更新', login: '登录' }[action];
    await runToolCommand(a, cmd, `${a.name} ${label}`);
    return { ok: true };
  });

  // ---- 本地安装 / 可执行文件路径 ----
  app.post<{ Params: { id: string }; Body: { file: string } }>('/api/tools/:id/local-install', async (req) => {
    const a = getAdapter(req.params.id);
    const file = str(req.body?.file, 'file').replace(/^"(.*)"$/, '$1');
    const cmd = await localInstallCommand(a, file);
    await runToolCommand(a, cmd, `${a.name} 本地安装`);
    return { ok: true, command: [cmd.command, ...cmd.args].join(' ') };
  });

  app.post<{ Params: { id: string } }>('/api/tools/:id/pick-installer', async (req) => {
    const a = getAdapter(req.params.id);
    return { path: await pickFile(a.localInstallTypes ?? [], `${a.name} - select installer`) };
  });

  app.post<{ Params: { id: string } }>('/api/tools/:id/pick-exe', async (req) => {
    const a = getAdapter(req.params.id);
    return { path: await pickFile(a.id === 'zcode-cli' ? ['.exe', '.cjs'] : ['.exe', '.cmd', '.bat'], `${a.name} - select executable`) };
  });

  /** 设置/清除可执行文件路径覆盖（exePath 为空表示清除，恢复走 PATH） */
  app.put<{ Params: { id: string }; Body: { exePath?: string } }>('/api/tools/:id/override', async (req) => {
    const a = getAdapter(req.params.id);
    const p = (req.body?.exePath ?? '').trim().replace(/^"(.*)"$/, '$1');
    if (p) {
      const st = await statSafe(p);
      if (!st?.isFile()) throw httpError(400, `文件不存在: ${p}`);
      if (!/\.(exe|cmd|bat|cjs|mjs|js)$/i.test(p)) throw httpError(400, '请选择 .exe / .cmd / .bat（或 Node 脚本 .cjs/.mjs/.js）');
    }
    await updateConfig((cfg) => {
      cfg.toolOverrides ??= {};
      if (p) cfg.toolOverrides[a.id] = { exePath: p };
      else delete cfg.toolOverrides[a.id];
    });
    clearWhichCache();
    try {
      return { ok: true, detect: await a.detect() };
    } catch (e) {
      return { ok: true, detect: { installed: false, error: (e as Error).message } };
    }
  });

  // ---- 原生配置文件 ----
  app.get<Id>('/api/tools/:id/configs', async (req) => {
    const a = getAdapter(req.params.id);
    const files = a.configFiles?.() ?? [];
    return Promise.all(files.map(async (f) => ({ ...f, exists: await exists(f.path) })));
  });

  app.get<{ Params: { id: string; fileId: string } }>('/api/tools/:id/configs/:fileId', async (req) => {
    const a = getAdapter(req.params.id);
    const f = findConfigFile(a, req.params.fileId);
    return { ...f, ...(await readConfigFile(f)) };
  });

  app.put<{ Params: { id: string; fileId: string }; Body: { content: string } }>('/api/tools/:id/configs/:fileId', async (req) => {
    const a = getAdapter(req.params.id);
    const f = findConfigFile(a, req.params.fileId);
    const backup = await writeConfigFile(a.id, f, String(req.body?.content ?? ''));
    return { ok: true, backup };
  });

  app.get<{ Params: { id: string; fileId: string } }>('/api/tools/:id/configs/:fileId/backups', async (req) => {
    const a = getAdapter(req.params.id);
    findConfigFile(a, req.params.fileId);
    return listBackups(a.id, req.params.fileId);
  });

  app.get<{ Params: { id: string; fileId: string; name: string } }>('/api/tools/:id/configs/:fileId/backups/:name', async (req) => {
    const a = getAdapter(req.params.id);
    findConfigFile(a, req.params.fileId);
    return { content: await readBackup(a.id, req.params.fileId, req.params.name) };
  });

  app.post<{ Params: { id: string; fileId: string; name: string } }>(
    '/api/tools/:id/configs/:fileId/backups/:name/restore',
    async (req) => {
      const a = getAdapter(req.params.id);
      const f = findConfigFile(a, req.params.fileId);
      await restoreBackup(a.id, f.id, req.params.name, f.path);
      return { ok: true };
    },
  );

  // ---- 会话 ----
  app.get<{ Params: { id: string }; Querystring: { cwd?: string } }>('/api/tools/:id/sessions', async (req) => {
    const a = getAdapter(req.params.id);
    if (!a.sessions) throw httpError(400, `${a.name} 不支持会话管理`);
    const cfg = await loadConfig();
    return a.sessions.list({ cwd: req.query.cwd || undefined, workspaces: cfg.workspaces.map((w) => w.path) });
  });

  app.delete<{ Params: { id: string; sid: string }; Querystring: { cwd?: string } }>('/api/tools/:id/sessions/:sid', async (req) => {
    const a = getAdapter(req.params.id);
    if (!a.sessions?.remove) throw httpError(400, `${a.name} 不支持删除会话，请在该工具内删除`);
    await a.sessions.remove(req.params.sid, { id: req.params.sid, title: '', updated: 0, cwd: req.query.cwd });
    return { ok: true };
  });

  /** 批量删除（清理旧会话）：逐个删除，单个失败不中断，返回成功数与失败明细 */
  app.post<{ Params: { id: string }; Body: { items: Array<{ id: string; cwd?: string }> } }>(
    '/api/tools/:id/sessions/delete-batch',
    async (req) => {
      const a = getAdapter(req.params.id);
      const remove = a.sessions?.remove;
      if (!remove) throw httpError(400, `${a.name} 不支持删除会话，请在该工具内删除`);
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      let ok = 0;
      const failed: Array<{ id: string; error: string }> = [];
      for (const it of items) {
        try {
          await remove(String(it.id), { id: String(it.id), title: '', updated: 0, cwd: it.cwd });
          ok++;
        } catch (e) {
          failed.push({ id: String(it.id), error: (e as Error).message });
        }
      }
      return { ok, failed };
    },
  );

  // ---- 账号 / 用量 / 模型 ----
  app.get<Id>('/api/tools/:id/accounts', async (req) => {
    const a = getAdapter(req.params.id);
    if (!a.accounts) throw httpError(400, `${a.name} 不支持账号管理`);
    return a.accounts.status();
  });

  app.get<Id>('/api/tools/:id/usage', async (req) => {
    const a = getAdapter(req.params.id);
    if (!a.usage) throw httpError(400, `${a.name} 不支持用量统计`);
    return { text: await a.usage() };
  });

  app.get<Id>('/api/tools/:id/models', async (req) => {
    const a = getAdapter(req.params.id);
    return a.listModels ? a.listModels() : [];
  });

  // ================= 启动 =================
  app.post<Body<LaunchRequest & { planId?: string }>>('/api/launch', async (req) => {
    const body = req.body ?? ({} as LaunchRequest);
    const cfg = await loadConfig();
    const plan = body.planId ? cfg.plans.find((p) => p.id === body.planId) : undefined;
    if (body.planId && !plan) throw httpError(404, '方案不存在');
    const r = await launch({ ...body, plan, toolId: plan?.toolId ?? str(body.toolId, 'toolId') });
    if (r.cwd !== cfg.lastWorkspace) await updateConfig((c) => void (c.lastWorkspace = r.cwd));
    return r;
  });

  app.post<Body<{ planId: string; cwd?: string }>>('/api/launch/check', async (req) => {
    const cfg = await loadConfig();
    const plan = cfg.plans.find((p) => p.id === req.body?.planId);
    if (!plan) throw httpError(404, '方案不存在');
    return { warnings: await checkLaunch({ plan, toolId: plan.toolId, cwd: req.body.cwd }) };
  });

  // ================= 模型服务 =================
  app.get('/api/provider-presets', async () => PROVIDER_PRESETS);

  app.get('/api/providers', async () => {
    const cfg = await loadConfig();
    return cfg.providers.map(providerView);
  });

  /** 新建/更新共用：apiKey 为 undefined 表示不改，空字符串表示清除 */
  async function upsertProvider(id: string | undefined, body: Partial<ProviderRecord> & { apiKey?: string }) {
    const enc = body.apiKey === undefined ? undefined : body.apiKey === '' ? null : await protect(body.apiKey.trim());
    return updateConfig(async (cfg) => {
      let p = id ? cfg.providers.find((x) => x.id === id) : undefined;
      if (id && !p) throw httpError(404, '模型服务不存在');
      if (!p) {
        p = { id: newId('pv_'), name: '', endpoints: {}, models: [], useProxy: false };
        cfg.providers.push(p);
      }
      p.name = str(body.name ?? p.name, 'name');
      p.presetId = body.presetId ?? p.presetId;
      if (body.endpoints) {
        p.endpoints = {};
        for (const k of PROTOCOLS) {
          const v = body.endpoints[k]?.trim();
          if (v) p.endpoints[k] = v.replace(/\/+$/, '');
        }
      }
      if (body.models) p.models = body.models.map((m) => m.trim()).filter(Boolean);
      if (body.useProxy !== undefined) p.useProxy = !!body.useProxy;
      if (body.opencodeProviderId !== undefined) p.opencodeProviderId = body.opencodeProviderId.trim() || undefined;
      if (body.opencodeEnvKey !== undefined) p.opencodeEnvKey = body.opencodeEnvKey.trim() || undefined;
      if (body.notes !== undefined) p.notes = body.notes;
      if (enc === null) {
        delete p.apiKeyEnc;
        delete p.apiKeyHint;
      } else if (enc) {
        p.apiKeyEnc = enc;
        p.apiKeyHint = mask(body.apiKey!.trim());
      }
      return providerView(p);
    });
  }

  app.post<Body<Partial<ProviderRecord> & { apiKey?: string }>>('/api/providers', async (req) => upsertProvider(undefined, req.body ?? {}));
  app.put<Id & Body<Partial<ProviderRecord> & { apiKey?: string }>>('/api/providers/:id', async (req) =>
    upsertProvider(req.params.id, req.body ?? {}),
  );

  app.delete<Id>('/api/providers/:id', async (req) =>
    updateConfig((cfg) => {
      const used = cfg.plans.filter((p) => p.providerId === req.params.id).map((p) => p.name);
      if (used.length) throw httpError(400, `仍被方案使用: ${used.join('、')}`);
      cfg.providers = cfg.providers.filter((p) => p.id !== req.params.id);
      return { ok: true };
    }),
  );

  /** 连通测试：可达性（直连/代理）+ 用真实请求验证密钥与模型 */
  app.post<Id & Body<{ model?: unknown }>>('/api/providers/:id/test', async (req) => {
    const cfg = await loadConfig();
    const p = cfg.providers.find((x) => x.id === req.params.id);
    if (!p) throw httpError(404, '模型服务不存在');
    return checkProvider(cfg, p, await decryptKey(p), str(req.body?.model, 'model', false) || undefined);
  });

  /** 方案测试：用方案的模型验证其模型服务（opencode 的 provider/model 去掉前缀） */
  app.post<Id>('/api/plans/:id/test', async (req) => {
    const cfg = await loadConfig();
    const plan = cfg.plans.find((x) => x.id === req.params.id);
    if (!plan) throw httpError(404, '方案不存在');
    if (!plan.providerId) throw httpError(400, '该方案使用官方账号，没有可测试的模型服务');
    const p = cfg.providers.find((x) => x.id === plan.providerId);
    if (!p) throw httpError(400, '方案引用的模型服务已被删除');
    const model = plan.model?.includes('/') ? plan.model.slice(plan.model.indexOf('/') + 1) : plan.model;
    return checkProvider(cfg, p, await decryptKey(p), model);
  });

  // ================= 方案 =================
  app.get('/api/plans', async () => (await loadConfig()).plans);

  function normalizePlan(body: Partial<Plan>, base?: Plan): Plan {
    const toolId = str(body.toolId ?? base?.toolId, 'toolId');
    getAdapter(toolId);
    return {
      id: base?.id ?? newId('pl_'),
      name: str(body.name ?? base?.name, 'name'),
      toolId,
      providerId: body.providerId || undefined,
      model: body.model?.trim() || undefined,
      smallModel: body.smallModel?.trim() || undefined,
      proxy: body.proxy || 'auto',
      workspace: body.workspace?.trim() || undefined,
      args: Array.isArray(body.args) ? body.args.map(String).filter(Boolean) : [],
      options: body.options ?? {},
    };
  }

  app.post<Body<Partial<Plan>>>('/api/plans', async (req) =>
    updateConfig((cfg) => {
      const p = normalizePlan(req.body ?? {});
      cfg.plans.push(p);
      return p;
    }),
  );

  app.put<Id & Body<Partial<Plan>>>('/api/plans/:id', async (req) =>
    updateConfig((cfg) => {
      const i = cfg.plans.findIndex((p) => p.id === req.params.id);
      if (i < 0) throw httpError(404, '方案不存在');
      cfg.plans[i] = normalizePlan(req.body ?? {}, cfg.plans[i]);
      return cfg.plans[i];
    }),
  );

  app.delete<Id>('/api/plans/:id', async (req) =>
    updateConfig((cfg) => {
      cfg.plans = cfg.plans.filter((p) => p.id !== req.params.id);
      return { ok: true };
    }),
  );

  // ================= 代理 =================
  app.get('/api/proxies', async () => {
    const cfg = await loadConfig();
    return { list: cfg.proxies, defaultProxyId: cfg.defaultProxyId };
  });

  function normalizeProxy(body: Partial<ProxyEntry>, id: string): ProxyEntry {
    const port = Number(body.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw httpError(400, '端口必须是 1-65535 的整数');
    return { id, name: str(body.name, 'name'), host: str(body.host, 'host'), port };
  }

  app.post<Body<Partial<ProxyEntry>>>('/api/proxies', async (req) =>
    updateConfig((cfg) => {
      const p = normalizeProxy(req.body ?? {}, newId('px_'));
      cfg.proxies.push(p);
      cfg.defaultProxyId ??= p.id;
      return p;
    }),
  );

  app.put<Id & Body<Partial<ProxyEntry>>>('/api/proxies/:id', async (req) =>
    updateConfig((cfg) => {
      const i = cfg.proxies.findIndex((p) => p.id === req.params.id);
      if (i < 0) throw httpError(404, '代理不存在');
      cfg.proxies[i] = normalizeProxy(req.body ?? {}, req.params.id);
      return cfg.proxies[i];
    }),
  );

  app.delete<Id>('/api/proxies/:id', async (req) =>
    updateConfig((cfg) => {
      const used = cfg.plans.filter((p) => p.proxy === req.params.id).map((p) => p.name);
      if (used.length) throw httpError(400, `仍被方案使用: ${used.join('、')}`);
      cfg.proxies = cfg.proxies.filter((p) => p.id !== req.params.id);
      if (cfg.defaultProxyId === req.params.id) cfg.defaultProxyId = cfg.proxies[0]?.id;
      return { ok: true };
    }),
  );

  app.post<Id>('/api/proxies/:id/default', async (req) =>
    updateConfig((cfg) => {
      if (!cfg.proxies.some((p) => p.id === req.params.id)) throw httpError(404, '代理不存在');
      cfg.defaultProxyId = req.params.id;
      return { ok: true };
    }),
  );

  app.post<Id>('/api/proxies/:id/test', async (req) => {
    const cfg = await loadConfig();
    const p = cfg.proxies.find((x) => x.id === req.params.id);
    if (!p) throw httpError(404, '代理不存在');
    return testProxy(p);
  });

  /** 并行测试全部代理；anyOk=false 表示当前没有可用的代理 */
  app.post('/api/proxies/health', async () => {
    const cfg = await loadConfig();
    const entries = await Promise.all(cfg.proxies.map(async (p) => [p.id, await testProxy(p)] as const));
    const results = Object.fromEntries(entries);
    return { results, anyOk: entries.some(([, r]) => !r.error) };
  });

  // ================= Clash Verge =================
  // 本服务实际监听的端口（下发 CORS 允许来源时用）
  const appPort = (req: { socket: { localPort?: number } }) => req.socket.localPort ?? DEFAULT_PORT;

  app.get('/api/clash/status', async (req) => clashStatus(await loadConfig(), appPort(req)));

  app.get('/api/clash/settings', async () => ({ settings: clashSettings(await loadConfig()), defaults: DEFAULT_CLASH_SETTINGS }));

  app.put<Body<Partial<ClashSettings>>>('/api/clash/settings', async (req) =>
    updateConfig((cfg) => {
      const b = req.body ?? {};
      const cur = clashSettings(cfg);
      const source = b.source ?? cur.source;
      if (!['cos', 'mirror', 'github'].includes(source)) throw httpError(400, '未知的下载源');
      const url = (v: unknown, field: string, fallback: string) => {
        const s = v === undefined ? fallback : str(v, field);
        if (!/^https?:\/\/\S+$/.test(s)) throw httpError(400, `${field} 必须是 http(s) 地址`);
        return s;
      };
      cfg.clash = {
        source,
        mirrorPrefix: url(b.mirrorPrefix, '镜像前缀', cur.mirrorPrefix),
        cosUrl: url(b.cosUrl, '对象存储地址', cur.cosUrl),
      };
      return cfg.clash;
    }),
  );

  app.get('/api/clash/install', async () => installJob());
  app.post('/api/clash/install', async () => startInstall(clashSettings(await loadConfig())));

  app.post('/api/clash/start', async () => {
    invalidateExeCache();
    const exe = await findVergeExe();
    if (!exe) throw httpError(400, '未安装 Clash Verge');
    await spawnDetached({ command: exe, args: [], cwd: dirname(exe) });
    return { ok: true };
  });

  app.post('/api/clash/apply', async (req) => applyController(appPort(req)));

  /** 把 Clash 的混合端口加入代理列表并设为默认 */
  app.post('/api/clash/adopt', async (req) => {
    const st = await clashStatus(await loadConfig(), appPort(req));
    if (!st.mixedPort) throw httpError(400, '读取不到 Clash 的混合端口（mixed-port），请先启动一次 Clash Verge');
    return updateConfig((cfg) => {
      let p = cfg.proxies.find((x) => (x.host === '127.0.0.1' || x.host === 'localhost') && x.port === st.mixedPort);
      if (!p) {
        p = { id: newId('px_'), name: 'Clash Verge', host: '127.0.0.1', port: st.mixedPort! };
        cfg.proxies.push(p);
      }
      cfg.defaultProxyId = p.id;
      return p;
    });
  });

  app.get('/api/clash/groups', async () => clashGroups());
  app.put<{ Params: { group: string }; Body: { name?: unknown } }>('/api/clash/groups/:group', async (req) => {
    await selectProxy(req.params.group, str(req.body?.name, 'name'));
    return { ok: true };
  });
  app.post<{ Params: { group: string } }>('/api/clash/groups/:group/delay', async (req) => groupDelay(req.params.group));
  app.put<Body<{ mode?: unknown }>>('/api/clash/mode', async (req) => setMode(str(req.body?.mode, 'mode')));

  app.post<Body<{ url?: unknown; name?: unknown }>>('/api/clash/import', async (req) => {
    await importSubscription(str(req.body?.url, 'url'), str(req.body?.name, 'name', false));
    return { ok: true };
  });

  app.get('/api/clash/backups', async () => listClashBackups());
  app.post('/api/clash/backups', async () => {
    const name = await createBackup('manual');
    if (!name) throw httpError(400, '还没有 Clash Verge 配置目录，无需备份');
    return { name };
  });
  app.post('/api/clash/backups/open', async () => {
    const dir = dirname(backupPath('x.zip'));
    await ensureDir(dir);
    spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  });
  /** 恢复：name = 本机备份；pick = 弹出文件选择框选外部 zip（如从别的电脑导出的备份） */
  app.post<Body<{ name?: unknown; pick?: unknown }>>('/api/clash/restore', async (req) => {
    if (req.body?.pick === true) {
      const file = await pickFile(['.zip'], 'Select Clash Verge backup');
      if (!file) return { cancelled: true };
      return restoreClash({ file });
    }
    return restoreClash({ name: str(req.body?.name, 'name') });
  });

  // ================= 工作区 =================
  app.get('/api/workspaces', async () => {
    const cfg = await loadConfig();
    return Promise.all(cfg.workspaces.map(async (w) => ({ ...w, exists: await exists(w.path) })));
  });

  app.post<Body<Partial<Workspace>>>('/api/workspaces', async (req) => {
    const p = str(req.body?.path, 'path').replace(/[\\/]+$/, '');
    if (!(await exists(p))) throw httpError(400, `目录不存在: ${p}`);
    return updateConfig((cfg) => {
      if (cfg.workspaces.some((w) => w.path.toLowerCase() === p.toLowerCase())) throw httpError(400, '该工作区已存在');
      const w = { path: p, name: req.body?.name?.trim() || p.split(/[\\/]/).pop() || p };
      cfg.workspaces.push(w);
      cfg.lastWorkspace ??= w.path;
      return w;
    });
  });

  app.put<Body<{ path: string; name: string }>>('/api/workspaces', async (req) =>
    updateConfig((cfg) => {
      const w = cfg.workspaces.find((x) => x.path === req.body?.path);
      if (!w) throw httpError(404, '工作区不存在');
      w.name = str(req.body.name, 'name');
      return w;
    }),
  );

  app.delete<{ Querystring: { path: string } }>('/api/workspaces', async (req) =>
    updateConfig((cfg) => {
      cfg.workspaces = cfg.workspaces.filter((w) => w.path !== req.query.path);
      if (cfg.lastWorkspace === req.query.path) cfg.lastWorkspace = cfg.workspaces[0]?.path;
      return { ok: true };
    }),
  );

  app.post<Body<{ path: string }>>('/api/workspaces/current', async (req) =>
    updateConfig((cfg) => {
      cfg.lastWorkspace = str(req.body?.path, 'path');
      return { ok: true };
    }),
  );

  app.post('/api/workspaces/pick', async () => ({ path: await pickFolder() }));
}
