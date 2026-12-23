/// <reference types="vitest/config" />
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const clientDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(clientDir, '..');

const apiProxyConfig = {
  '/api': {
    target: 'http://localhost:5000',
    changeOrigin: true,
  },
  '/socket.io': {
    target: 'http://localhost:5000',
    changeOrigin: true,
    ws: true,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: apiProxyConfig,
  },
  preview: {
    port: 4173,
    proxy: apiProxyConfig,
  },
  test: {
    environment: 'jsdom',
    globals: false,
    // Run frontend test files sequentially to avoid jsdom/React.lazy worker CPU contention.
    fileParallelism: false,
    include: ['../tests/client/**/*.test.{ts,tsx}'],
    setupFiles: [path.resolve(repoRoot, 'tests/client/setup.ts')],
    css: false,
  },
});
