// SPDX-License-Identifier: GPL-3.0-only
import { createRouter, createWebHistory } from 'vue-router';

// Every view is a lazy chunk, so a phone opening live results downloads only what it shows.
// `meta.layout` picks the shell in App.vue: 'public', 'operator' or 'admin'.
export const routes = [
  {
    path: '/',
    name: 'home',
    component: () => import('./views/HomeView.vue'),
    meta: { layout: 'public', title: 'AXti.me RM' },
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

router.afterEach((to) => {
  const title = /** @type {string | undefined} */ (to.meta.title);
  document.title = title && title !== 'AXti.me RM' ? `${title} · AXti.me RM` : 'AXti.me RM';
});
