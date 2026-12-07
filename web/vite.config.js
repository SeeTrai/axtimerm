// SPDX-License-Identifier: GPL-3.0-only
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// In dev, Vite serves the app and forwards API and socket traffic to the Node server.
// scripts/dev.js works out the server's address from its config and passes it in; running Vite
// on its own falls back to AXTIME_PORT or the default port.
const target =
  process.env.AXTIME_DEV_PROXY_TARGET || `http://localhost:${process.env.AXTIME_PORT || '5181'}`;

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
