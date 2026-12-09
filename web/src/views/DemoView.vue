<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The demo club: a made-up club beside your own, to try every screen. The install owner adds
     and removes it here; its logins, PINs and the demo timer are listed for whoever may use them. -->
<script setup>
import { FlaskConical, Trash2 } from '@lucide/vue';
import { computed, onMounted, ref } from 'vue';
import { ROLES } from '../../../server/src/auth/permissions.js';
import * as demoApi from '../api/demo.js';
import DemoTimerCard from '../components/DemoTimerCard.vue';
import PageHeader from '../components/PageHeader.vue';
import { deviceToday } from '../demo.js';
import { useAuthStore } from '../stores/auth.js';
import { useClubsStore } from '../stores/clubs.js';
import { useConfirmStore } from '../stores/confirm.js';
import { useDemoStore } from '../stores/demo.js';
import { useToastsStore } from '../stores/toasts.js';

const auth = useAuthStore();
const clubs = useClubsStore();
const demo = useDemoStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const busy = ref(false);
const error = ref('');

onMounted(() =>
  demo.load({ force: true }).catch((err) => {
    error.value = err instanceof Error ? err.message : String(err);
  }),
);

const info = computed(() => demo.info);
const club = computed(() => info.value?.demo ?? null);
const isOwner = computed(() => auth.can('clubs.create'));
const canTime = computed(() =>
  club.value?.todayEventId
    ? auth.can('timing.manage', { clubId: club.value.clubId, eventId: club.value.todayEventId })
    : false,
);
const base = computed(() => (club.value ? `/c/${club.value.shortName}` : ''));
const todayPath = computed(() =>
  club.value?.todayEventId ? `${base.value}/events/${club.value.todayEventId}` : '',
);
/** @param {string} role */
const roleName = (role) => ROLES[/** @type {keyof typeof ROLES} */ (role)] ?? role;

async function add() {
  busy.value = true;
  error.value = '';
  try {
    const res = await demoApi.addDemo(deviceToday());
    demo.set(res);
    await clubs.load({ force: true }).catch(() => {});
    toasts.success(res.message ?? 'The demo club is ready.');
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function remove() {
  const ok = await confirm.ask({
    title: 'Remove the demo club?',
    message:
      'This deletes the demo club with its members, events and results, and signs out its logins. Your own clubs are not touched. You can add the demo again later.',
    confirmLabel: 'Remove the demo club',
    danger: true,
  });
  if (!ok) return;
  busy.value = true;
  error.value = '';
  try {
    demo.set(await demoApi.removeDemo());
    await clubs.load({ force: true }).catch(() => {});
    toasts.success('The demo club is gone.');
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Demo club" />
    <p class="muted">
      The demo club is a made-up autocross club that sits beside your own: about 150 members, a
      season of seven finished events with standings, and today's event part way through its
      first heat. Try every screen on it, train volunteers or take screenshots; nothing you do
      there touches your own clubs.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>

    <template v-if="info && !club">
      <div v-if="isOwner" class="card stack">
        <p>There is no demo club yet. Adding it takes a few seconds (up to a minute on a Raspberry Pi).</p>
        <p v-if="busy || info.adding" role="status">Adding the demo club: building a season of results…</p>
        <p>
          <button class="btn btn-primary" type="button" :disabled="busy || info.adding" data-testid="demo-add" @click="add">
            <FlaskConical :size="18" aria-hidden="true" /> Add the demo club
          </button>
        </p>
      </div>
      <p v-else class="card">There is no demo club. The owner of this AXti.me can add one here.</p>
    </template>

    <template v-if="club">
      <div class="card stack" data-testid="demo-club">
        <h2>{{ club.name }}</h2>
        <ul class="links">
          <li><RouterLink :to="base">Club home</RouterLink></li>
          <li v-if="todayPath"><RouterLink :to="todayPath">Today's event</RouterLink> (live results, Time Keeper, queue, cones)</li>
          <li v-if="todayPath"><RouterLink :to="`${todayPath}/results`">Live results</RouterLink></li>
          <li v-if="club.seasonYear">
            <RouterLink :to="`${base}/seasons/${club.seasonYear}/standings`">Season standings</RouterLink>
          </li>
        </ul>
      </div>

      <DemoTimerCard v-if="canTime" />
      <p v-else-if="club.todayEventId" class="muted">
        Sign in as the demo Time Keeper (below) or the owner to start the demo timer, which runs
        today's event by itself.
      </p>

      <div v-if="info?.logins" class="card stack">
        <h2>Demo logins</h2>
        <p class="muted">
          One per role, all with the password <strong>{{ info.password }}</strong>. They only
          reach the demo club. Use a private window to stay signed in as yourself here.
        </p>
        <table class="list" data-testid="demo-logins">
          <thead>
            <tr><th scope="col">User name</th><th scope="col">Role</th></tr>
          </thead>
          <tbody>
            <tr v-for="login in info.logins" :key="login.username">
              <td><code>{{ login.username }}</code></td>
              <td>{{ roleName(login.role) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="info?.pins && todayPath" class="card stack">
        <h2>Today's PINs</h2>
        <p class="muted">
          Volunteers sign in on a phone at <RouterLink :to="`${todayPath}/login`">today's event PIN login</RouterLink>.
        </p>
        <table class="list" data-testid="demo-pins">
          <thead>
            <tr><th scope="col">Role</th><th scope="col">PIN</th></tr>
          </thead>
          <tbody>
            <tr v-for="pin in info.pins" :key="pin.role">
              <td>{{ roleName(pin.role) }}</td>
              <td><code>{{ pin.pin }}</code></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="isOwner" class="card stack">
        <h2>Remove the demo club</h2>
        <p class="muted">Deletes the demo club and everything in it. Your own clubs stay as they are.</p>
        <p>
          <button class="btn btn-danger" type="button" :disabled="busy" data-testid="demo-remove" @click="remove">
            <Trash2 :size="18" aria-hidden="true" /> Remove the demo club
          </button>
        </p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.list {
  width: 100%;
  max-width: 32rem;
  border-collapse: collapse;
}
.list th,
.list td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
}
.links {
  margin: 0;
  padding-left: var(--space-4);
}
.links li {
  margin-bottom: var(--space-1);
}
h2 {
  margin: 0;
  font-size: var(--font-size-3);
}
</style>
