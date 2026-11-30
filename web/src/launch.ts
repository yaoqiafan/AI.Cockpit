import { reactive } from 'vue';
import type { Plan } from '../../src/shared/types';
import { attempt, post, toast } from './api';
import { refreshWorkspaces } from './store';

// 启动流程：先检查方案（冲突/缺 key 等），有警告时让用户确认再启动

export const pendingLaunch = reactive({
  open: false,
  warnings: [] as string[],
  body: null as null | Record<string, unknown>,
  title: '',
});

async function doLaunch(body: Record<string, unknown>) {
  const r = await attempt(() => post<{ notes: string[]; cwd: string }>('/launch', body));
  if (r) {
    toast(`已在新窗口启动 · ${r.cwd}`, 'ok', 5000);
    for (const n of r.notes) toast(n, 'info', 6000);
    refreshWorkspaces().catch(() => {});
  }
}

export async function launchPlan(plan: Plan, cwd?: string, extra: Record<string, unknown> = {}) {
  const body = { planId: plan.id, cwd, ...extra };
  const chk = await attempt(() => post<{ warnings: string[] }>('/launch/check', { planId: plan.id, cwd }));
  if (!chk) return;
  if (chk.warnings.length) {
    Object.assign(pendingLaunch, { open: true, warnings: chk.warnings, body, title: plan.name });
    return;
  }
  await doLaunch(body);
}

/** 不经方案、用工具默认配置（官方账号）启动 */
export async function launchTool(toolId: string, cwd?: string, extra: Record<string, unknown> = {}) {
  await doLaunch({ toolId, cwd, ...extra });
}

export async function confirmPending() {
  const body = pendingLaunch.body;
  pendingLaunch.open = false;
  if (body) await doLaunch(body);
}
