import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { refreshPath } from '../core/exec.js';
import { exists, writeFileAtomic } from '../core/fsutil.js';
import { SERVER_FILE } from '../core/paths.js';
import { getToken, shutdown, type ServerInfo } from '../core/service.js';
import { APP_VERSION, registerRoutes } from './routes.js';

export { findRunningServer, type ServerInfo } from '../core/service.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** 构建产物里 web 位于 dist/web；开发时（tsx 运行 src/）回退到项目根的 dist/web */
async function webRoot(): Promise<string | null> {
  for (const p of [path.join(here, '..', 'web'), path.join(here, '..', '..', 'dist', 'web')]) {
    if (await exists(path.join(p, 'index.html'))) return p;
  }
  return null;
}

export async function startServer(opts: { port: number; dev?: boolean; background?: boolean }): Promise<ServerInfo> {
  // 开发模式用固定 token，方便 vite dev server 代理；正式运行用持久化 token，重启后网页无需重新打开
  const token = opts.dev ? 'dev' : await getToken();
  const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024 });

  // ---- 安全：仅接受本机 Host（防 DNS rebinding）+ API 需要 token ----
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
      return reply.code(403).send({ error: 'forbidden host' });
    }
    if (req.url.startsWith('/api/') && req.headers['x-cockpit-token'] !== token) {
      return reply.code(401).send({ error: '无效的访问令牌，请通过 aicockpit-go 重新打开界面' });
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const code = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (code >= 500) console.error(err);
    reply.code(code).send({ error: err.message });
  });

  app.get('/api/ping', async () => ({ ok: true, pid: process.pid }));
  await registerRoutes(app);

  const root = await webRoot();
  if (root) {
    await app.register(fastifyStatic, { root, index: ['index.html'] });
  } else {
    app.get('/', async (_req, reply) =>
      reply.type('text/html').send('<p>前端尚未构建：请运行 <code>npm run build:web</code>，开发时请访问 vite dev server。</p>'),
    );
  }

  let port = opts.port;
  try {
    await app.listen({ host: '127.0.0.1', port });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || opts.dev) throw e;
    await app.listen({ host: '127.0.0.1', port: 0 });
  }
  const addr = app.server.address();
  if (addr && typeof addr === 'object') port = addr.port;

  const info: ServerInfo = {
    port,
    token,
    pid: process.pid,
    startedAt: Date.now(),
    version: APP_VERSION,
    mode: opts.background ? 'background' : 'foreground',
  };
  await writeFileAtomic(SERVER_FILE, JSON.stringify(info));

  // 预先读取最新 PATH，避免第一次检测 / 启动时等待
  void refreshPath();

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  // 关闭控制台窗口时（前台模式）
  process.once('SIGHUP', shutdown);
  return info;
}
