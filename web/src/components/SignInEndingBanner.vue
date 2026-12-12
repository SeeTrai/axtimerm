<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A role (PIN) sign-in ends 12 hours after it starts (Time Keeper 24). Warn ahead, with a way to
     sign in again, so nobody is logged out mid-run without notice; when it ends, go to the PIN
     page. -->
<script setup>
import { Clock } from '@lucide/vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ROLES } from '../../../server/src/auth/permissions.js';
import * as authApi from '../api/auth.js';
import { reportUnauthorized } from '../api/client.js';
import { useAuthStore } from '../stores/auth.js';
import { signInWarning } from '../workers.js';

const auth = useAuthStore();
const route = useRoute();
const now = ref(Date.now());
const timer = setInterval(() => {
  now.value = Date.now();
}, 15_000);
onBeforeUnmount(() => clearInterval(timer));

const role = computed(() => auth.me.role ?? '');
const warning = computed(() =>
  auth.isWorker ? signInWarning(auth.sessionEndsAt, role.value, now.value) : null,
);
const roleName = computed(() => ROLES[/** @type {keyof typeof ROLES} */ (role.value)] ?? 'role');
const endsAtText = computed(() =>
  auth.sessionEndsAt === null
    ? ''
    : new Date(auth.sessionEndsAt).toLocaleTimeString(undefined, { timeStyle: 'short' }),
);
const again = computed(() => {
  const { clubShort } = route.params;
  if (typeof clubShort !== 'string' || auth.me.eventId == null) return null;
  return {
    name: 'event-login',
    params: { clubShort, id: String(auth.me.eventId) },
    query: { next: route.fullPath, role: role.value },
  };
});

// At the end time, ask the server: signed in again in another tab means a new end time;
// otherwise the sign-in is over, so leave the screen as a 401 would. Checked on every tick until
// there's an answer, so a Wi-Fi dropout at the end time doesn't leave the screen up.
let checking = false;
watch(now, async () => {
  if (!auth.isWorker || auth.sessionEndsAt === null || now.value < auth.sessionEndsAt) return;
  if (checking) return;
  checking = true;
  try {
    const current = await authApi.fetchMe();
    if (current.role) auth.me = current;
    else reportUnauthorized();
  } catch {
    // Server out of reach: try again on the next tick.
  } finally {
    checking = false;
  }
});
</script>

<template>
  <p v-if="warning" class="sign-in-bar" role="alert" data-testid="sign-in-ending">
    <Clock :size="16" aria-hidden="true" />
    <span v-if="auth.me.sessionEndsWithPin">
      The {{ roleName }} PIN stops working in {{ warning.minutesLeft }} min (at
      {{ endsAtText }}). Ask the event admin for a new PIN to keep going.
    </span>
    <span v-else>
      Your {{ roleName }} sign-in ends in {{ warning.minutesLeft }} min (at {{ endsAtText }}).
      Sign in again with the PIN to keep going.
    </span>
    <RouterLink v-if="again && !auth.me.sessionEndsWithPin" :to="again" class="btn">
      Sign in again
    </RouterLink>
  </p>
</template>

<style scoped>
.sign-in-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-1) var(--space-4);
  font-size: var(--font-size-1);
  color: var(--color-text);
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-warn);
}
.sign-in-bar svg {
  flex: none;
  color: var(--color-warn);
}
</style>
