// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

/**
 * Builds the service worker (P6.7): web/sw.js with the app shell to precache (index.html, the
 * entry's scripts and styles, the manifest and icons) and a version that changes with them, so
 * a new build replaces the old cache.
 * @returns {import('vite').Plugin}
 */
function serviceWorker() {
  return {
    name: 'axtime-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const shell = new Set(['/', '/index.html', '/manifest.webmanifest', '/icon-192.png']);
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
        shell.add(`/${chunk.fileName}`);
        for (const file of chunk.imports) shell.add(`/${file}`);
        for (const file of chunk.viteMetadata?.importedCss ?? []) shell.add(`/${file}`);
      }
      const list = [...shell].sort();
      const version = createHash('sha256').update(list.join('\n')).digest('hex').slice(0, 12);
      const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('__PRECACHE__', JSON.stringify(list));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

// In dev, Vite serves the app and forwards API and socket traffic to the Node server.
// scripts/dev.js works out the server's address from its config and passes it in; running Vite
// on its own falls back to AXTIME_PORT or the default port.
const target =
  process.env.AXTIME_DEV_PROXY_TARGET || `http://localhost:${process.env.AXTIME_PORT || '5181'}`;

export default defineConfig({
  plugins: [vue(), serviceWorker()],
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
    // Source maps only for the end-to-end coverage run (web/test/e2e/coverage.js), so release
    // builds stay as small as before.
    sourcemap: process.env.AXTIME_E2E_COVERAGE === '1',
  },
});
