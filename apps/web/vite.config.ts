import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
export default defineConfig(({ mode }) => {
  const target =
    loadEnv(mode, process.cwd()).VITE_API_PROXY_TARGET ??
    'http://127.0.0.1:4000';
  const proxy = { '/api': target, '/v1': target };
  return {
    plugins: [react(), tailwind()],
    server: { host: '127.0.0.1', proxy },
    preview: { host: '127.0.0.1', proxy },
    test: { environmentOptions: { jsdom: { url: 'http://127.0.0.1:5173/' } } },
  };
});
