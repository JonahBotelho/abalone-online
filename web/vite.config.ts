import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    headers: isolationHeaders,
    proxy: {
      '/api': 'http://localhost:5180',
      '/health': 'http://localhost:5180',
      '/hubs': { target: 'http://localhost:5180', ws: true },
    },
    fs: {
      allow: ['..'],
    },
  },
  preview: {
    headers: isolationHeaders,
  },
  test: {
    include: ['../tests/web/**/*.test.ts', '../tests/web/**/*.test.tsx'],
    environment: 'node',
    globals: true,
  },
});
