// npm 安装后钩子：全局安装（npm i -g）时默认开启开机自启，并在后台启动服务；升级时重启旧服务以加载新版本。
// - 本地开发（npm install）不做任何事
// - 设置环境变量 AICOCKPIT_NO_AUTOSTART=1 可跳过
// - 任何失败都不影响安装本身
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
const isGlobal = process.env.npm_config_global === 'true' || process.env.npm_config_location === 'global';

function run(...args) {
  const r = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit', windowsHide: true, timeout: 60000 });
  return r.status === 0;
}

try {
  if (isGlobal && process.platform === 'win32' && !process.env.AICOCKPIT_NO_AUTOSTART && existsSync(cli)) {
    run('autostart', 'on');
    // 已有旧版本在运行（升级）→ 重启；否则直接启动
    run('restart');
    console.log('aicockpit-go：已开启开机自启并在后台启动服务。运行 aicockpit-go 打开界面，aicockpit-go status 查看状态。');
  }
} catch {
  /* 忽略 */
}
