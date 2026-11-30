#!/usr/bin/env node
// 静默 node:sqlite 的 ExperimentalWarning（读取 Z Code 会话时使用），其他警告照常输出
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
  if (String(typeof w === 'string' ? w : w.message).includes('SQLite')) return;
  return (emitWarning as (...a: unknown[]) => void)(w, ...rest);
}) as typeof process.emitWarning;
import { loadAdapters } from './adapters/registry.js';
import { launch } from './core/services.js';
import {
  LOG_FILE,
  autostartStatus,
  findRunningServer,
  readServerFile,
  refreshAutostartIfStale,
  setAutostart,
  startBackground,
  stopServer,
  type ServerInfo,
} from './core/service.js';
import { loadConfig, DEFAULT_PORT } from './core/store.js';
import { openBrowser } from './core/terminal.js';
import { APP_VERSION } from './server/routes.js';
import { startServer } from './server/index.js';

const HELP = `
aicockpit-go v${APP_VERSION} —— AI 编程工具统一驾驶舱

用法:
  aicockpit-go                 打开 Web 管理界面（服务未运行时先在后台启动）
  aicockpit-go start           在后台启动服务（无窗口，关闭终端不影响）
      --port <端口>            指定端口（默认 ${DEFAULT_PORT}，被占用时自动换）
      --open                   启动后打开浏览器
  aicockpit-go stop            停止服务
  aicockpit-go restart         重启服务（后台）
  aicockpit-go status          查看服务状态与开机自启状态
  aicockpit-go autostart [on|off]
                               开启 / 关闭开机自启（不带参数时显示当前状态）
  aicockpit-go ui [选项]       在当前窗口前台运行服务（关闭窗口即退出，适合调试）
      --port <端口>  --no-open
  aicockpit-go run <方案名>    不打开界面，直接在新窗口启动某个方案
      --cwd <目录>             指定工作目录（默认用方案或上次的工作区）
  aicockpit-go --version
`;

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const urlOf = (s: ServerInfo) => `http://127.0.0.1:${s.port}/?t=${s.token}`;

function fmtUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d && `${d} 天`, h && `${h} 小时`, `${m} 分钟`].filter(Boolean).join(' ');
}

async function printStatus(): Promise<void> {
  const s = await findRunningServer();
  const auto = await autostartStatus();
  console.log('');
  if (s) {
    console.log(`  服务状态   ● 运行中`);
    console.log(`  地址       http://127.0.0.1:${s.port}/`);
    console.log(`  进程       PID ${s.pid}（${s.mode === 'background' ? '后台运行' : '前台窗口运行'}）`);
    if (s.version) console.log(`  版本       v${s.version}${s.version !== APP_VERSION ? `（已安装 v${APP_VERSION}，重启后生效）` : ''}`);
    if (s.startedAt) console.log(`  已运行     ${fmtUptime(Date.now() - s.startedAt)}（${new Date(s.startedAt).toLocaleString()} 启动）`);
  } else {
    const stale = await readServerFile();
    console.log(`  服务状态   ○ 未运行${stale ? '（上次未正常退出）' : ''}`);
  }
  console.log(
    `  开机自启   ${!auto.supported ? '不支持（仅 Windows）' : auto.enabled ? (auto.stale ? '已开启（路径已过期，下次启动服务时自动修正）' : '已开启') : '未开启'}`,
  );
  console.log(`  日志       ${LOG_FILE}`);
  console.log('');
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args[0] : 'open';

  if (args.includes('--version') || args.includes('-v')) {
    console.log(APP_VERSION);
    return;
  }
  if (args.includes('--help') || args.includes('-h') || cmd === 'help') {
    console.log(HELP);
    return;
  }

  const port = Number(argValue(args, '--port')) || undefined;

  switch (cmd) {
    case 'open': {
      const { info, already } = await startBackground({ port });
      console.log(already ? `aicockpit-go 已在运行（PID ${info.pid}），正在打开浏览器…` : `已在后台启动 aicockpit-go（PID ${info.pid}），正在打开浏览器…`);
      console.log(`  http://127.0.0.1:${info.port}/`);
      if (!args.includes('--no-open')) openBrowser(urlOf(info));
      return;
    }
    case 'start': {
      const after = Number(argValue(args, '--after')) || undefined;
      await refreshAutostartIfStale();
      const { info, already } = await startBackground({ port, afterPid: after });
      console.log(already ? `aicockpit-go 已在运行（PID ${info.pid}）` : `已在后台启动 aicockpit-go（PID ${info.pid}）`);
      console.log(`  http://127.0.0.1:${info.port}/`);
      if (args.includes('--open')) openBrowser(urlOf(info));
      return;
    }
    case 'stop': {
      const info = await stopServer();
      console.log(info ? `已停止 aicockpit-go（PID ${info.pid}）` : 'aicockpit-go 未在运行');
      return;
    }
    case 'restart': {
      const old = await stopServer();
      const { info } = await startBackground({ port: port ?? old?.port });
      console.log(`已重启 aicockpit-go（PID ${info.pid}）  http://127.0.0.1:${info.port}/`);
      return;
    }
    case 'status':
      await printStatus();
      return;
    case 'autostart': {
      const sub = args[1];
      if (sub === 'on' || sub === 'enable') {
        await setAutostart(true);
        console.log('已开启开机自启：登录 Windows 后自动在后台启动服务');
      } else if (sub === 'off' || sub === 'disable') {
        await setAutostart(false);
        console.log('已关闭开机自启');
      } else {
        const a = await autostartStatus();
        console.log(!a.supported ? '开机自启仅支持 Windows' : a.enabled ? `已开启${a.stale ? '（路径已过期）' : ''}\n  ${a.command}` : '未开启');
      }
      return;
    }
    case 'run': {
      await loadAdapters();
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
    case 'ui': {
      await loadAdapters();
      const dev = args.includes('--dev');
      const background = args.includes('--background');
      const noOpen = args.includes('--no-open');
      if (!dev) {
        const running = await findRunningServer();
        if (running) {
          console.log(`aicockpit-go 已在运行（PID ${running.pid}），正在打开浏览器: http://127.0.0.1:${running.port}/`);
          if (!noOpen) openBrowser(urlOf(running));
          return;
        }
      }
      const cfg = await loadConfig();
      const info = await startServer({ port: port || cfg.settings.port || DEFAULT_PORT, dev, background });
      console.log('');
      console.log(`  aicockpit-go v${APP_VERSION} 已启动${background ? '（后台）' : ''}  PID ${info.pid}`);
      console.log(`  地址: ${dev ? 'http://127.0.0.1:5173/ (vite dev)' : `http://127.0.0.1:${info.port}/`}`);
      if (!background) console.log('  关闭此窗口或按 Ctrl+C 退出服务（想关窗口后继续运行，请用 aicockpit-go start）');
      console.log('');
      if (!noOpen && !dev && !background) openBrowser(urlOf(info));
      return;
    }
    default:
      throw new Error(`未知命令: ${cmd}\n${HELP}`);
  }
}

main().catch((e) => {
  console.error(`\n[aicockpit-go] ${(e as Error).message}`);
  process.exit(1);
});
