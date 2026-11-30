import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  plugins: [vue(), tailwindcss()],
  build: {
    outDir: fileURLToPath(new URL('../dist/web', import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    // 开发时把 /api 转发到 `npm run dev:server` 起的后端（固定 token=dev）
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:17860',
        changeOrigin: true,
        headers: { 'x-cockpit-token': 'dev' },
      },
    },
  },
});
