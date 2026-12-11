// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from './stores/auth.js';
import { useClubsStore } from './stores/clubs.js';

// Every view is a lazy chunk, so a phone opening live results downloads only what it shows.
// Route meta:
//   layout      'public' | 'operator' | 'admin' (App.vue picks the shell)
//   title       browser tab title
//   requiresAuth / permission   checked by the guard below; the server checks again
export const routes = [
  {
    path: '/',
    name: 'home',
    component: () => import('./views/ClubChooserView.vue'),
    meta: { layout: 'public', title: 'AXti.me RM' },
    // rm's club chooser only appeared with two or more clubs; with one, go straight to it.
    beforeEnter: async () => {
      const clubs = useClubsStore();
      await clubs.load({ force: true }).catch(() => {});
      const [only, ...rest] = clubs.items;
      return only && rest.length === 0
        ? { name: 'club-home', params: { clubShort: only.shortName } }
        : true;
    },
  },
  {
    path: '/about',
    name: 'about',
    component: () => import('./views/AboutView.vue'),
    meta: { layout: 'public', title: 'About' },
  },
  {
    path: '/clubs/new',
    name: 'club-new',
    component: () => import('./views/club/NewClubView.vue'),
    meta: { layout: 'admin', title: 'Add a club', permission: 'clubs.create' },
  },
  {
    path: '/backups',
    name: 'backups',
    component: () => import('./views/BackupsView.vue'),
    meta: { layout: 'admin', title: 'Backups', permission: 'backups.manage' },
  },
  {
    path: '/server',
    name: 'server-settings',
    component: () => import('./views/ServerSettingsView.vue'),
    meta: { layout: 'admin', title: 'Server settings', permission: 'server.manage' },
  },
  {
    path: '/import-rm',
    name: 'rm-import',
    component: () => import('./views/RmImportView.vue'),
    meta: { layout: 'admin', title: 'Import from RM 2', permission: 'clubs.create' },
  },
  {
    path: '/demo',
    name: 'demo',
    component: () => import('./views/DemoView.vue'),
    meta: { layout: 'public', title: 'Demo club' },
  },
  {
    path: '/c/:clubShort',
    name: 'club-home',
    component: () => import('./views/club/ClubHomeView.vue'),
    meta: { layout: 'public', title: 'Club' },
  },
  {
    path: '/c/:clubShort/events/new',
    name: 'event-new',
    component: () => import('./views/club/NewEventView.vue'),
    meta: { layout: 'admin', title: 'New event', permission: 'events.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)',
    name: 'event-home',
    component: () => import('./views/club/EventHomeView.vue'),
    meta: { layout: 'public', title: 'Event' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/setup',
    name: 'event-setup',
    component: () => import('./views/club/EventSetupView.vue'),
    meta: { layout: 'admin', title: 'Event setup', permission: 'events.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/registration',
    name: 'event-registration',
    component: () => import('./views/club/RegistrationView.vue'),
    meta: { layout: 'operator', title: 'Registration', permission: 'registration.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/registration/run-groups',
    name: 'event-class-run-groups',
    component: () => import('./views/club/ClassRunGroupsView.vue'),
    meta: { layout: 'operator', title: 'Run groups by class', permission: 'registration.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/print',
    name: 'event-print',
    component: () => import('./views/club/PrintablesView.vue'),
    meta: { layout: 'admin', title: 'Printables', permission: 'checkin.drivers' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/pins',
    name: 'event-pins',
    component: () => import('./views/club/WorkerPinsView.vue'),
    meta: { layout: 'admin', title: 'Worker PINs', permission: 'events.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/login',
    name: 'event-login',
    component: () => import('./views/auth/WorkerLoginView.vue'),
    meta: { layout: 'public', title: 'Worker login' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/workers',
    name: 'event-workers',
    component: () => import('./views/club/WorkerCheckinView.vue'),
    meta: { layout: 'operator', title: 'Worker check-in', permission: 'checkin.workers' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/check-in',
    name: 'event-checkin',
    component: () => import('./views/club/DriverCheckinView.vue'),
    meta: { layout: 'operator', title: 'Driver check-in', permission: 'checkin.drivers' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/time-keeper',
    name: 'event-time-keeper',
    component: () => import('./views/club/TimeKeeperView.vue'),
    meta: { layout: 'operator', title: 'Time Keeper', permission: 'timing.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/runs',
    name: 'event-runs',
    component: () => import('./views/club/RunsView.vue'),
    meta: { layout: 'public', title: 'Runs' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/results',
    name: 'event-results',
    component: () => import('./views/club/ResultsView.vue'),
    meta: { layout: 'public', title: 'Results' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/announcer',
    name: 'event-announcer',
    component: () => import('./views/club/AnnouncerView.vue'),
    meta: { layout: 'public', title: 'Announcer' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/on-course',
    name: 'event-on-course',
    component: () => import('./views/club/OnCourseView.vue'),
    meta: { layout: 'public', title: 'On course' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/chrono',
    name: 'event-chrono',
    component: () => import('./views/club/ChronoView.vue'),
    meta: { layout: 'public', title: 'Chrono' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/timer-display',
    name: 'event-timer-display',
    component: () => import('./views/club/TimerDisplayView.vue'),
    meta: { layout: 'public', title: 'Timer display' },
  },
  {
    // The race-day Leaderboard is the season standings as of this event, as rm's event
    // leaderboard was; this page finds the season and opens them.
    path: '/c/:clubShort/events/:id(\\d+)/leaderboard',
    name: 'event-leaderboard',
    component: () => import('./views/club/EventLeaderboardView.vue'),
    meta: { layout: 'public', title: 'Leaderboard' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/points',
    name: 'event-points',
    component: () => import('./views/club/EventPointsView.vue'),
    meta: { layout: 'public', title: 'Event points' },
  },
  {
    path: '/c/:clubShort/seasons/:year(\\d{4})/standings',
    name: 'season-standings',
    component: () => import('./views/club/SeasonStandingsView.vue'),
    meta: { layout: 'public', title: 'Season standings' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/course-map',
    name: 'event-course-map',
    component: () => import('./views/club/CourseMapView.vue'),
    meta: { layout: 'public', title: 'Course map' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/results/print',
    name: 'event-print-results',
    component: () => import('./views/club/PrintResultsView.vue'),
    meta: { layout: 'public', title: 'Printable results' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/runs/:runId(\\d+)',
    name: 'event-run',
    component: () => import('./views/club/RunView.vue'),
    meta: { layout: 'public', title: 'Run' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/raw-times',
    name: 'event-raw-times',
    component: () => import('./views/club/RawTimesView.vue'),
    meta: { layout: 'operator', title: 'Raw times', permission: 'timing.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/audit',
    name: 'event-audit',
    component: () => import('./views/club/AuditView.vue'),
    meta: { layout: 'admin', title: 'Audit', permission: 'audit.view' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/manual-timer',
    name: 'event-manual-timer',
    component: () => import('./views/club/ManualTimerView.vue'),
    meta: { layout: 'operator', title: 'Manual Timer', permission: 'timing.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/cones',
    name: 'event-cones',
    component: () => import('./views/club/ConeCounterView.vue'),
    meta: { layout: 'operator', title: 'Cone Counter', permission: 'cones.enter' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/queue',
    name: 'event-queue',
    component: () => import('./views/club/CarQueuerView.vue'),
    meta: { layout: 'operator', title: 'Car Queuer', permission: 'queue.manage' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/tech',
    name: 'event-tech',
    component: () => import('./views/club/TechView.vue'),
    meta: { layout: 'operator', title: 'Tech inspection', permission: 'tech.inspect' },
  },
  {
    path: '/c/:clubShort/events/:id(\\d+)/registration/import',
    name: 'event-registration-import',
    component: () => import('./views/club/RegistrationImportView.vue'),
    meta: { layout: 'operator', title: 'Import registrations', permission: 'registration.manage' },
  },
  {
    // The same page for a Time Keeper who signed in with the event's PIN: an event-scoped session
    // only gets in through a page of its event (the badge on the Time Keeper links here).
    path: '/c/:clubShort/events/:id(\\d+)/hardware',
    name: 'event-hardware',
    component: () => import('./views/club/HardwareView.vue'),
    meta: { layout: 'operator', title: 'Timing hardware', permission: 'timing.manage' },
  },
  {
    path: '/c/:clubShort/admin/hardware',
    name: 'club-hardware',
    component: () => import('./views/club/HardwareView.vue'),
    meta: { layout: 'admin', title: 'Timing hardware', permission: 'timing.manage' },
  },
  {
    path: '/c/:clubShort/admin/settings',
    name: 'club-settings',
    component: () => import('./views/club/ClubSettingsView.vue'),
    meta: { layout: 'admin', title: 'Club settings', permission: 'club.manage' },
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
    path: '/c/:clubShort/admin/seasons',
    name: 'club-seasons',
    component: () => import('./views/club/SeasonsView.vue'),
    meta: { layout: 'admin', title: 'Seasons', permission: 'club.manage' },
  },
  {
    path: '/c/:clubShort/admin/seasons/:year(\\d{4})',
    name: 'club-season',
    component: () => import('./views/club/SeasonView.vue'),
    meta: { layout: 'admin', title: 'Season', permission: 'club.manage' },
  },
  {
    path: '/c/:clubShort/admin/members',
    name: 'club-members',
    component: () => import('./views/club/MembersView.vue'),
    meta: { layout: 'admin', title: 'Members', permission: 'members.manage' },
  },
  {
    path: '/c/:clubShort/admin/members/import',
    name: 'club-members-import',
    component: () => import('./views/club/MemberImportView.vue'),
    meta: { layout: 'admin', title: 'Import members', permission: 'members.manage' },
  },
  {
    path: '/c/:clubShort/admin/members/:id(\\d+)',
    name: 'club-member',
    component: () => import('./views/club/MemberView.vue'),
    meta: { layout: 'admin', title: 'Member', permission: 'members.manage' },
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
    path: '/dev/ui',
    name: 'ui-kit',
    component: () => import('./views/dev/UiKitView.vue'),
    meta: { layout: 'public', title: 'UI kit' },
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
    // Event pages pass their event, so event-scoped worker sessions (P3.7) get in.
    const scope =
      to.path.includes('/events/') && to.params.id ? { eventId: Number(to.params.id) } : {};
    if (permission && !auth.can(permission, scope)) return { name: 'forbidden' };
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

let firstNavigation = true;
router.afterEach((to, from, failure) => {
  if (failure) return;
  const title = /** @type {string | undefined} */ (to.meta.title);
  document.title = title && title !== 'AXti.me RM' ? `${title} · AXti.me RM` : 'AXti.me RM';
  // After a client-side navigation, move focus to the new page so keyboard and screen reader
  // users start at its content (a full page load already starts at the top).
  if (firstNavigation) {
    firstNavigation = false;
    return;
  }
  // A change to the query alone (search as you type, paging) stays on the same page: leave focus
  // where it is, or typing in a search box would stop after the first pause.
  if (to.path === from.path) return;
  requestAnimationFrame(() => document.getElementById('main')?.focus({ preventScroll: true }));
});

/**
 * A safe place to go after login: only paths inside this app.
 * @param {unknown} next
 * @returns {string}
 */
export function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}
