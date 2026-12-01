import type { ProviderPreset } from '../shared/types.js';

// =========================================================
//  模型服务预设。端点与模型名以各家官方文档为准，
//  这里只作为新建时的默认值，用户可随时修改。
// =========================================================

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    presetId: 'anthropic',
    name: 'Anthropic 官方',
    endpoints: { anthropic: 'https://api.anthropic.com' },
    models: [],
    useProxy: true,
    opencodeProviderId: 'anthropic',
    opencodeEnvKey: 'ANTHROPIC_API_KEY',
    notes: '使用 Claude 账号登录时无需新建此服务，方案里不选模型服务即可',
  },
  {
    presetId: 'deepseek',
    name: 'DeepSeek',
    endpoints: { anthropic: 'https://api.deepseek.com/anthropic', openai: 'https://api.deepseek.com' },
    models: ['deepseek-v4-pro', 'deepseek-flash'],
    useProxy: false,
    opencodeProviderId: 'deepseek',
    opencodeEnvKey: 'DEEPSEEK_API_KEY',
  },
  {
    presetId: 'zhipu-coding',
    name: '智谱 GLM Coding Plan',
    endpoints: { anthropic: 'https://open.bigmodel.cn/api/anthropic', openai: 'https://open.bigmodel.cn/api/coding/paas/v4' },
    models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'],
    useProxy: false,
    opencodeProviderId: 'zhipuai-coding-plan',
    // opencode 的 zhipuai-coding-plan 从 ZHIPU_API_KEY 读取密钥（opencode v2.4.3 实测）
    opencodeEnvKey: 'ZHIPU_API_KEY',
    notes: '编码套餐需使用专用 Coding 端点',
  },
  {
    presetId: 'zhipu',
    name: '智谱开放平台 (按量)',
    endpoints: { openai: 'https://open.bigmodel.cn/api/paas/v4' },
    models: ['glm-5.4', 'glm-4.7'],
    useProxy: false,
    opencodeProviderId: 'zhipuai',
  },
  {
    presetId: 'zai-coding',
    name: 'Z.AI Coding Plan (国际)',
    endpoints: { anthropic: 'https://api.z.ai/api/anthropic', openai: 'https://api.z.ai/api/coding/paas/v4' },
    models: ['glm-5.4', 'glm-5.3'],
    useProxy: true,
    opencodeProviderId: 'zai-coding-plan',
  },
  {
    presetId: 'gemini',
    name: 'Google Gemini API',
    endpoints: { gemini: 'https://generativelanguage.googleapis.com' },
    models: [],
    useProxy: true,
    notes: '用于 Antigravity CLI 的 API Key 模式（modelProvider=gemini + GEMINI_API_KEY）；用 Google 账号登录时无需添加',
  },
  {
    presetId: 'custom',
    name: '自定义 / 中转站',
    endpoints: {},
    models: [],
    useProxy: false,
  },
];
