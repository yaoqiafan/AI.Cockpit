import os from 'node:os';
import path from 'node:path';

export const HOME = os.homedir();
export const IS_WIN = process.platform === 'win32';

/** 应用数据目录，可用 AICOCKPIT_HOME 覆盖（便于测试） */
export const APP_DIR =
  process.env.AICOCKPIT_HOME ||
  (IS_WIN && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'AICockpit')
    : path.join(HOME, '.aicockpit'));

export const CONFIG_FILE = path.join(APP_DIR, 'config.json');
export const BACKUP_DIR = path.join(APP_DIR, 'backups');
export const RUNTIME_DIR = path.join(APP_DIR, 'runtime');
/** 用户自定义适配器插件目录（*.mjs / *.js，默认导出 ToolAdapter） */
export const PLUGIN_DIR = path.join(APP_DIR, 'adapters');
/** 正在运行的服务实例信息（端口 + token），用于单实例复用 */
export const SERVER_FILE = path.join(RUNTIME_DIR, 'server.json');
