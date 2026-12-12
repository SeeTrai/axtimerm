// SPDX-License-Identifier: AGPL-3.0-only
import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { can as canDo } from '../../../server/src/auth/permissions.js';
import * as authApi from '../api/auth.js';
import * as workersApi from '../api/workers.js';
import { reconnectSocket } from '../realtime/socket.js';

/** Who is logged in, and whether the install still needs its first-run setup. */
export const useAuthStore = defineStore('auth', () => {
  /** @type {import('vue').Ref<import('../api/auth.js').Me>} */
  const me = ref({ user: null });
  /**
   * When a role (PIN) sign-in ends, on this device's clock (the server sends the time left, so a
   * phone whose clock is wrong still warns on time); null for user logins.
   * @type {import('vue').Ref<number | null>}
   */
  const sessionEndsAt = ref(null);
  watch(me, (current) => {
    sessionEndsAt.value =
      typeof current.sessionEndsInMs === 'number' ? Date.now() + current.sessionEndsInMs : null;
  });
  const needsSetup = ref(false);
  const loaded = ref(false);
  /** @type {Promise<void> | null} */
  let loading = null;

  const loggedIn = computed(() => Boolean(me.value.role));
  /** Logged in with an event role's PIN rather than a user account. */
  const isWorker = computed(() => loggedIn.value && me.value.user === null);

  /**
   * Load setup status and the session once; later calls reuse the answer. A failed load isn't
   * kept, so the next navigation tries again (a fresh install must still reach setup once the
   * Wi-Fi is back).
   */
  function ensureLoaded() {
    loading ??= (async () => {
      try {
        const [status, current] = await Promise.all([
          authApi.fetchSetupStatus(),
          authApi.fetchMe(),
        ]);
        needsSetup.value = status.needsSetup;
        me.value = current;
        loaded.value = true;
      } catch {
        // Server unreachable: treat as logged out for now; pages show their own connection errors.
        me.value = { user: null };
        loading = null;
      }
    })();
    return loading;
  }

  /** The server said this session is gone (expired, or logged out from elsewhere). */
  function sessionEnded() {
    me.value = { user: null };
    reconnectSocket();
  }

  /** @param {Parameters<typeof authApi.login>[0]} credentials */
  async function login(credentials) {
    me.value = await authApi.login(credentials);
    reconnectSocket();
  }

  /**
   * Log in with an event worker PIN (P3.7): a session for that one event.
   * @param {number} eventId
   * @param {{ role: string, pin: string }} body
   */
  async function workerLogin(eventId, body) {
    me.value = await workersApi.workerLogin(eventId, body);
    reconnectSocket();
  }

  async function logout() {
    await authApi.logout();
    me.value = { user: null };
    reconnectSocket();
  }

  /** @param {Parameters<typeof authApi.runSetup>[0]} body */
  async function setup(body) {
    const result = await authApi.runSetup(body);
    me.value = result.me;
    needsSetup.value = false;
    reconnectSocket();
    return result;
  }

  /** @param {Parameters<typeof authApi.changePassword>[0]} body */
  async function changePassword(body) {
    me.value = await authApi.changePassword(body);
  }

  /**
   * Whether to show a control. The server checks again on every request.
   * @param {import('../../../server/src/auth/permissions.js').Permission} permission
   * @param {{ clubId?: number | null, eventId?: number | null }} [scope]
   */
  function can(permission, scope) {
    const { role, clubId = null, eventId = null } = me.value;
    return role ? canDo({ role, clubId, eventId }, permission, scope) : false;
  }

  return {
    me,
    sessionEndsAt,
    isWorker,
    needsSetup,
    loaded,
    loggedIn,
    ensureLoaded,
    sessionEnded,
    login,
    workerLogin,
    logout,
    setup,
    changePassword,
    can,
  };
});
