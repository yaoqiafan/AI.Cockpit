import { createApp } from 'vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import App from './App.vue';
import './style.css';

// 用 hash 路由：后端只需提供静态 index.html，无需 SPA 回退
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: () => import('./views/Dashboard.vue'), meta: { title: '驾驶舱' } },
    { path: '/plans', component: () => import('./views/Plans.vue'), meta: { title: '方案' } },
    { path: '/sessions', component: () => import('./views/Sessions.vue'), meta: { title: '会话历史' } },
    { path: '/providers', component: () => import('./views/Providers.vue'), meta: { title: '模型服务' } },
    { path: '/tools', component: () => import('./views/Tools.vue'), meta: { title: '工具' } },
    { path: '/tools/:id', component: () => import('./views/ToolDetail.vue'), meta: { title: '工具' } },
    { path: '/skills', component: () => import('./views/Skills.vue'), meta: { title: '技能' } },
    { path: '/proxies', component: () => import('./views/Proxies.vue'), meta: { title: '代理' } },
    { path: '/doctor', component: () => import('./views/Doctor.vue'), meta: { title: '环境体检' } },
    { path: '/mcp', component: () => import('./views/Mcp.vue'), meta: { title: 'MCP' } },
    { path: '/usage', component: () => import('./views/Usage.vue'), meta: { title: '用量' } },
    { path: '/service', component: () => import('./views/Service.vue'), meta: { title: '服务' } },
    { path: '/docs', component: () => import('./views/Docs.vue'), meta: { title: '使用文档' } },
    { path: '/workspaces', component: () => import('./views/Workspaces.vue'), meta: { title: '工作区' } },
  ],
});

createApp(App).use(router).mount('#app');
