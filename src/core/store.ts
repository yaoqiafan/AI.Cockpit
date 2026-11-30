import type { AppConfig } from '../shared/types.js';
import { CONFIG_FILE } from './paths.js';
import { exists, readText, writeFileAtomic } from './fsutil.js';
import { setOverrides } from './overrides.js';

export const DEFAULT_PORT = 17860;

function defaults(): AppConfig {
  return {
    version: 1,
    proxies: [{ id: 'local', name: '本机 Clash', host: '127.0.0.1', port: 7890 }],
    defaultProxyId: 'local',
    providers: [],
    plans: [],
    workspaces: [],
    settings: { port: DEFAULT_PORT },
  };
}

let cache: AppConfig | null = null;
let writeChain: Promise<void> = Promise.resolve();

export async function loadConfig(): Promise<AppConfig> {
  if (cache) return cache;
  const d = defaults();
  if (await exists(CONFIG_FILE)) {
    try {
      const raw = JSON.parse(await readText(CONFIG_FILE)) as Partial<AppConfig>;
      cache = { ...d, ...raw, settings: { ...d.settings, ...(raw.settings ?? {}) } } as AppConfig;
      setOverrides(cache.toolOverrides);
      return cache;
    } catch (e) {
      throw new Error(`配置文件损坏，请检查 ${CONFIG_FILE}: ${(e as Error).message}`);
    }
  }
  cache = d;
  return cache;
}

/** 以“读-改-写”方式更新配置；写入串行化，避免并发请求互相覆盖 */
export async function updateConfig<T>(mutator: (cfg: AppConfig) => T | Promise<T>): Promise<T> {
  let result!: T;
  const job = writeChain.then(async () => {
    const cfg = await loadConfig();
    result = await mutator(cfg);
    setOverrides(cfg.toolOverrides);
    await writeFileAtomic(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  });
  writeChain = job.catch(() => {});
  await job;
  return result;
}
