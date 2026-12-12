// SPDX-License-Identifier: AGPL-3.0-only
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { setUnauthorizedHandler } from './api/client.js';
import { captureInstallPrompt } from './composables/useInstallPrompt.js';
import { connectSocket } from './realtime/socket.js';
import { router } from './router.js';
import { useAuthStore } from './stores/auth.js';
import { initTheme } from './theme.js';
import './styles/tokens.css';
import './styles/base.css';
import './styles/utilities.css';

initTheme();
const app = createApp(App).use(createPinia()).use(router);

// A 401 while logged in means the session ended (it expired, or the password was changed on
// another device). Forget it, and send pages that need a login back to the login page. A failed
// login attempt also answers 401, but nobody is logged in then, so it stays on the page.
setUnauthorizedHandler(() => {
  const auth = useAuthStore();
  if (!auth.loggedIn) return;
  // A role sign-in that ended goes back to its event's PIN page, not the username login.
  const workerEventId = auth.isWorker ? auth.me.eventId : null;
  const workerRole = auth.me.role ?? '';
  auth.sessionEnded();
  const route = router.currentRoute.value;
  if (route.meta.requiresAuth || route.meta.permission) {
    const clubShort = route.params.clubShort;
    router.replace(
      workerEventId != null && typeof clubShort === 'string'
        ? {
            name: 'event-login',
            params: { clubShort, id: String(workerEventId) },
            query: { next: route.fullPath, role: workerRole, ended: '1' },
          }
        : { name: 'login', query: { next: route.fullPath } },
    );
  }
});

app.mount('#app');
connectSocket();

// The browser may offer "install this app" on any page; keep the offer for the results page.
captureInstallPrompt();

// The service worker (P6.7) keeps the app and the last results opening when the event Wi-Fi
// drops. Only in a build: in dev it would cache files Vite is still changing. Browsers allow it
// only on a secure origin: https, or localhost on the server's own computer. Phones on the
// event Wi-Fi reach the server over plain http, so they get the results kept in localStorage
// while the page stays open, but no offline reload or install (see docs/features.md).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
