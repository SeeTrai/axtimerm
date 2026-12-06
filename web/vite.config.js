// SPDX-License-Identifier: GPL-3.0-only
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// In dev, Vite serves the app and forwards API and socket traffic to the Node server.
const serverPort = process.env.AXTIME_PORT || '3000';
const target = `http://localhost:${serverPort}`;

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target },
      '/socket.io': { target, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Phones on event Wi-Fi: keep the output modern and small, no legacy polyfills.
    target: 'es2022',
  },
});
