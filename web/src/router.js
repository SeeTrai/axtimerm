// SPDX-License-Identifier: GPL-3.0-only
import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth.js';

// Every view is a lazy chunk, so a phone opening live results downloads only what it shows.
// Route meta:
//   layout      'public' | 'operator' | 'admin' (App.vue picks the shell)
//   title       browser tab title
//   requiresAuth / permission   checked by the guard below; the server checks again
export const routes = [
  {
    path: '/',
    name: 'home',
    component: () => import('./views/HomeView.vue'),
    meta: { layout: 'public', title: 'AXti.me RM' },
  },
  {
    path: '/setup',
    name: 'setup',
    component: () => import('./views/auth/SetupView.vue'),
    meta: { layout: 'public', title: 'Set up' },
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('./views/auth/LoginView.vue'),
    meta: { layout: 'public', title: 'Log in' },
  },
  {
    path: '/account/password',
    name: 'change-password',
    component: () => import('./views/auth/ChangePasswordView.vue'),
    meta: { layout: 'admin', title: 'Change password', requiresAuth: true },
  },
  {
    path: '/c/:clubShort/admin/users',
    name: 'club-users',
    component: () => import('./views/club/UsersView.vue'),
    meta: { layout: 'admin', title: 'Users', permission: 'club.manage' },
  },
  {
    path: '/help/roles',
    name: 'help-roles',
    component: () => import('./views/help/RolesHelpView.vue'),
    meta: { layout: 'public', title: 'Roles explained' },
  },
  {
    path: '/not-allowed',
    name: 'forbidden',
    component: () => import('./views/ForbiddenView.vue'),
    meta: { layout: 'public', title: 'Not allowed' },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('./views/NotFoundView.vue'),
    meta: { layout: 'public', title: 'Not found' },
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  await auth.ensureLoaded();

  // A fresh install only offers the setup wizard.
  if (auth.needsSetup) return to.name === 'setup' ? true : { name: 'setup' };
  if (to.name === 'setup') return { name: 'home' };

  const permission = /** @type {any} */ (to.meta.permission);
  if (to.meta.requiresAuth || permission) {
    if (!auth.loggedIn) return { name: 'login', query: { next: to.fullPath } };
    if (permission && !auth.can(permission)) return { name: 'forbidden' };
  }
  // A temporary password must be replaced before anything else that needs a login or a
  // permission.
  if (
    auth.me.user?.mustChangePassword &&
    (to.meta.requiresAuth || permission) &&
    to.name !== 'change-password'
  ) {
    return { name: 'change-password', query: { next: to.fullPath } };
  }
  return true;
});

router.afterEach((to) => {
  const title = /** @type {string | undefined} */ (to.meta.title);
  document.title = title && title !== 'AXti.me RM' ? `${title} · AXti.me RM` : 'AXti.me RM';
});

/**
 * A safe place to go after login: only paths inside this app.
 * @param {unknown} next
 * @returns {string}
 */
export function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}
