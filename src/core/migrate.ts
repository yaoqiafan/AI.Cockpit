import crypto from 'node:crypto';
import type { AppConfig, MigrationBundle, ProviderRecord } from '../shared/types.js';
import { mask, protect, unprotect } from './secrets.js';
import { updateConfig } from './store.js';

// =========================================================
//  配置迁移包：把方案、模型服务、代理、工作区、npm 源、Clash 下载源打包，
//  在另一台电脑导入。
//  密钥在本机用 DPAPI 加密（绑定当前 Windows 用户），换电脑无法解密：
//   - 不设密码：导出不含密钥，导入后需重新填写
//   - 设密码：密钥用 scrypt(密码) + AES-256-GCM 重新加密写入包中，导入时用同一密码解开，
//     再用新电脑的 DPAPI 加密保存
//  工具可执行文件路径与机器相关，不导出。
// =========================================================

const FORMAT = 'aicockpit-go/config-bundle';

function deriveKey(password: string, salt: Buffer): Buffer {
  return crypto.scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

function seal(plain: string, password: string): string {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [salt, iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

function open(sealed: string, password: string): string {
  const [salt, iv, tag, data] = sealed.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, salt), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

export async function exportBundle(cfg: AppConfig, appVersion: string, password?: string): Promise<MigrationBundle> {
  const providers = await Promise.all(
    cfg.providers.map(async (p) => {
      const { apiKeyEnc, ...rest } = p;
      if (!password || !apiKeyEnc) return { ...rest, apiKeyHint: undefined };
      return { ...rest, apiKeySealed: seal(await unprotect(apiKeyEnc), password) };
    }),
  );
  return {
    format: FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    appVersion,
    withKeys: !!password,
    proxies: cfg.proxies,
    defaultProxyId: cfg.defaultProxyId,
    providers,
    plans: cfg.plans,
    workspaces: cfg.workspaces,
    npmRegistry: cfg.npmRegistry,
    clash: cfg.clash,
  };
}

export interface ImportResult {
  added: Record<string, number>;
  replaced: Record<string, number>;
  skipped: Record<string, number>;
  keysImported: number;
}

/**
 * 导入：按 id 合并。overwrite=true 时同 id 覆盖，否则跳过。
 * 方案引用的模型服务 / 代理 id 保持不变，因此同一批导出的内容互相引用正确。
 */
export async function importBundle(b: MigrationBundle, password: string | undefined, overwrite: boolean): Promise<ImportResult> {
  if (b?.format !== FORMAT) throw new Error('不是 aicockpit-go 的配置迁移包');
  if (b.withKeys && !password) throw new Error('该迁移包含加密的密钥，请输入导出时设置的密码');

  // 先解密全部密钥：密码错误时整体失败，不会导入一半
  const keys = new Map<string, string>();
  for (const p of b.providers ?? []) {
    if (!p.apiKeySealed) continue;
    try {
      keys.set(p.id, open(p.apiKeySealed, password!));
    } catch {
      throw new Error('密码错误，无法解密迁移包中的密钥');
    }
  }
  const protectedKeys = new Map<string, string>();
  for (const [id, k] of keys) protectedKeys.set(id, await protect(k));

  const r: ImportResult = { added: {}, replaced: {}, skipped: {}, keysImported: 0 };
  const bump = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);

  await updateConfig((cfg) => {
    const merge = <T extends { id?: string; path?: string }>(kind: string, target: T[], incoming: T[] | undefined, keyOf: (x: T) => string, map?: (x: T) => T) => {
      for (const raw of incoming ?? []) {
        const x = map ? map(raw) : raw;
        const i = target.findIndex((t) => keyOf(t) === keyOf(x));
        if (i < 0) {
          target.push(x);
          bump(r.added, kind);
        } else if (overwrite) {
          target[i] = x;
          bump(r.replaced, kind);
        } else bump(r.skipped, kind);
      }
    };
    merge('代理', cfg.proxies, b.proxies, (x) => x.id);
    const before = new Set(cfg.providers.map((p) => p.id));
    merge('模型服务', cfg.providers, b.providers as ProviderRecord[], (x) => x.id, (raw) => {
      const { apiKeySealed: _s, ...p } = raw as ProviderRecord & { apiKeySealed?: string };
      const enc = protectedKeys.get(p.id);
      return enc ? { ...p, apiKeyEnc: enc, apiKeyHint: mask(keys.get(p.id)!) } : { ...p, apiKeyEnc: undefined, apiKeyHint: undefined };
    });
    // 只统计实际写入（新增或覆盖）的密钥
    r.keysImported = [...protectedKeys.keys()].filter((id) => !before.has(id) || overwrite).length;
    merge('方案', cfg.plans, b.plans, (x) => x.id);
    merge('工作区', cfg.workspaces, b.workspaces, (x) => x.path.toLowerCase());
    if (b.defaultProxyId && cfg.proxies.some((p) => p.id === b.defaultProxyId) && (overwrite || !cfg.defaultProxyId)) cfg.defaultProxyId = b.defaultProxyId;
    if (b.npmRegistry && (overwrite || !cfg.npmRegistry)) cfg.npmRegistry = b.npmRegistry;
    if (b.clash && (overwrite || !cfg.clash)) cfg.clash = b.clash;
  });
  return r;
}
