// =========================================================
//  aicockpit-go 适配器插件示例
//
//  复制到 %LOCALAPPDATA%\AICockpit\adapters\ 下（文件名任意，.mjs），
//  在界面「工具」页点「重新加载插件」即可出现在工具列表中。
//
//  必需成员: id / name / detect() / buildLaunch()
//  其余成员可选，缺失时界面自动隐藏对应功能。
//  完整接口定义见 src/adapters/types.ts
// =========================================================

import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

function sh(cmd, args) {
  return new Promise((resolve) => {
    execFile('cmd.exe', ['/d', '/c', cmd, ...args], { windowsHide: true }, (err, stdout) =>
      resolve(err ? null : String(stdout).trim()),
    );
  });
}

/** @type {import('../src/adapters/types').ToolAdapter} */
export default {
  id: 'deepcode',
  name: 'Deep Code',
  kind: 'cli',
  description: '面向 DeepSeek 的第三方终端编程助手（示例插件）',
  homepage: 'https://api-docs.deepseek.com/quick_start/agent_integrations/deepcode/',
  // 能接入哪些协议的模型服务；方案编辑时只会列出兼容的服务
  protocols: ['openai'],

  async detect() {
    const v = await sh('deepcode', ['--version']);
    return v ? { installed: true, version: v } : { installed: false };
  },

  installCommand: () => ({ command: 'npm', args: ['install', '-g', '@vegamo/deepcode-cli'] }),
  updateCommand: () => ({ command: 'npm', args: ['install', '-g', '@vegamo/deepcode-cli@latest'] }),

  // ctx: { plan, provider, apiKey, cwd, resumeId, continueLast, proxyUrl }
  async buildLaunch(ctx) {
    const env = {};
    // 具体环境变量名以该工具文档为准，这里仅示意
    if (ctx.apiKey) env.DEEPSEEK_API_KEY = ctx.apiKey;
    return { command: 'deepcode', args: [...(ctx.plan?.args ?? [])], env };
  },

  configFiles: () => [
    { id: 'config', label: '配置文件', path: path.join(os.homedir(), '.deepcode', 'settings.json'), format: 'json' },
  ],
};
