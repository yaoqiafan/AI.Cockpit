#!/usr/bin/env node
// 静默 node:sqlite 的 ExperimentalWarning（读取 Z Code 会话时使用），其他警告照常输出
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
  if (String(typeof w === 'string' ? w : w.message).includes('SQLite')) return;
  return (emitWarning as (...a: unknown[]) => void)(w, ...rest);
}) as typeof process.emitWarning;
import { loadAdapters } from './adapters/registry.js';
import { launch } from './core/services.js';
import { loadConfig, DEFAULT_PORT } from './core/store.js';
import { openBrowser } from './core/terminal.js';
import { APP_VERSION } from './server/routes.js';
import { findRunningServer, startServer } from './server/index.js';

const HELP = `
aicockpit-go v${APP_VERSION} —— AI 编程工具统一驾驶舱

用法:
  aicockpit-go                 打开 Web 管理界面（已在运行则直接打开浏览器）
  aicockpit-go ui [选项]       同上
      --port <端口>            指定端口（默认 ${DEFAULT_PORT}，被占用时自动换）
      --no-open                不自动打开浏览器
  aicockpit-go run <方案名>    不打开界面，直接在新窗口启动某个方案
      --cwd <目录>             指定工作目录（默认用方案或上次的工作区）
  aicockpit-go --version
`;

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args[0] : 'ui';

  if (args.includes('--version') || args.includes('-v')) {
    console.log(APP_VERSION);
    return;
  }
  if (args.includes('--help') || args.includes('-h') || cmd === 'help') {
    console.log(HELP);
    return;
  }

  await loadAdapters();

  if (cmd === 'run') {
    const name = args[1];
    if (!name) throw new Error('请指定方案名，例如: aicockpit-go run "Claude + DeepSeek"');
    const cfg = await loadConfig();
    const plan = cfg.plans.find((p) => p.name === name || p.id === name);
    if (!plan) {
      throw new Error(`找不到方案「${name}」。现有方案: ${cfg.plans.map((p) => p.name).join('、') || '（无）'}`);
    }
    const r = await launch({ plan, toolId: plan.toolId, cwd: argValue(args, '--cwd') });
    console.log(`已在新窗口启动「${plan.name}」  目录: ${r.cwd}`);
    for (const n of r.notes) console.log('  - ' + n);
    return;
  }

  if (cmd !== 'ui') throw new Error(`未知命令: ${cmd}\n${HELP}`);

  const dev = args.includes('--dev');
  const noOpen = args.includes('--no-open');

  if (!dev) {
    const running = await findRunningServer();
    if (running) {
      const url = `http://127.0.0.1:${running.port}/?t=${running.token}`;
      console.log(`aicockpit-go 已在运行（PID ${running.pid}），正在打开浏览器: http://127.0.0.1:${running.port}/`);
      if (!noOpen) openBrowser(url);
      return;
    }
  }

  const cfg = await loadConfig();
  const port = Number(argValue(args, '--port')) || cfg.settings.port || DEFAULT_PORT;
  const info = await startServer({ port, dev });
  const url = `http://127.0.0.1:${info.port}/?t=${info.token}`;
  console.log('');
  console.log(`  aicockpit-go v${APP_VERSION} 已启动`);
  console.log(`  地址: ${dev ? 'http://127.0.0.1:5173/ (vite dev)' : url}`);
  console.log('  关闭此窗口或按 Ctrl+C 退出服务');
  console.log('');
  if (!noOpen && !dev) openBrowser(url);
}

main().catch((e) => {
  console.error(`\n[aicockpit-go] ${(e as Error).message}`);
  process.exit(1);
});
