<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The hub of one event (rm's event_home): what's running now, the counters, and links to every
     event-day screen. UI redesign step 9: a summary card on top (live, now running, counters with
     bars), then the screens as tiles in three groups, with the phone code and worker login beside
     them on a laptop. -->
<script setup>
import {
  CalendarPlus,
  Car,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Flag,
  Gauge,
  KeyRound,
  ListOrdered,
  Map as MapIcon,
  Medal,
  Megaphone,
  Monitor,
  Printer,
  Radio,
  ScrollText,
  Settings,
  Timer,
  TimerReset,
  Trophy,
  UserCheck,
  Users,
  Wrench,
} from '@lucide/vue';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import AppDialog from '../../components/AppDialog.vue';
import DemoTimerCard from '../../components/DemoTimerCard.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import LiveSyncCard from '../../components/LiveSyncCard.vue';
import PhoneQrCard from '../../components/PhoneQrCard.vue';
import SelectField from '../../components/SelectField.vue';
import UsbBackupLine from '../../components/UsbBackupLine.vue';
import { formatEventDate } from '../../eventForm.js';
import { nextDayDefaults } from '../../multiDay.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useDemoStore } from '../../stores/demo.js';
import { useToastsStore } from '../../stores/toasts.js';

/**
 * The screens of this event, grouped, each shown when the login may open it (public ones always).
 * @typedef {{ to: string, label: string, text: string, icon: unknown, perm?: string }} Tile
 */
/** @type {{ key: string, title: string, tiles: Tile[] }[]} */
const TILE_GROUPS = [
  {
    key: 'roles',
    title: 'Event roles',
    tiles: [
      { to: 'time-keeper', label: 'Time Keeper', text: 'Queue, finished runs and fixes for timing mistakes.', icon: Timer, perm: 'timing.manage' },
      { to: 'cones', label: 'Cone Counter', text: 'Enter cone calls and penalties from the course.', icon: ClipboardList, perm: 'cones.enter' },
      { to: 'queue', label: 'Car Queuer', text: 'Put cars in line for the start as they pull up.', icon: Flag, perm: 'queue.manage' },
      { to: 'manual-timer', label: 'Manual Timer', text: 'A stopwatch that times cars when there is no timing hardware.', icon: TimerReset, perm: 'timing.manage' },
      { to: 'raw-times', label: 'Raw times', text: 'Every time received, and the run it went to.', icon: Clock, perm: 'timing.manage' },
      { to: 'workers', label: 'Worker Check-in', text: 'Who works which station, each session.', icon: Users, perm: 'checkin.workers' },
      { to: 'tech', label: 'Tech Inspector', text: 'Tick each car that passes tech.', icon: Wrench, perm: 'tech.inspect' },
    ],
  },
  {
    key: 'results',
    title: 'Results',
    tiles: [
      { to: 'results', label: 'Live results', text: 'Class, PAX and overall results, live on any phone. No login needed.', icon: Trophy },
      { to: 'announcer', label: 'Announcer', text: 'Every finish with places gained and gaps, plus who is on course and up next.', icon: Megaphone },
      { to: 'leaderboard', label: 'Leaderboard', text: 'Season standings as of this event, class and PAX, with this event’s points as times come in.', icon: Medal },
      { to: 'points', label: 'Event points', text: 'Only the class and PAX points this event earns, live.', icon: Medal },
      { to: 'on-course', label: 'On course', text: 'Cars on course with running clocks, the newest finishes and who is at the start line.', icon: Car },
      { to: 'timer-display', label: 'Timer display', text: 'The last finish in huge type for a TV, with who is on course and up next.', icon: Monitor },
      { to: 'chrono', label: 'Chrono', text: 'Timer boxes for each car on course and every run with its splits, for the timing crew.', icon: Gauge },
      { to: 'results/print', label: 'Print and export', text: 'Results laid out for paper; organizers also download CSV and an HTML results page here.', icon: Printer },
    ],
  },
  {
    key: 'admin',
    title: 'Administration',
    tiles: [
      { to: 'registration', label: 'Registration', text: 'Sign drivers up, numbers and classes.', icon: ClipboardCheck, perm: 'registration.manage' },
      { to: 'check-in', label: 'Driver check-in', text: 'Check drivers in, mark them paid, fix cars and numbers.', icon: UserCheck, perm: 'checkin.drivers' },
      { to: 'print', label: 'Printables', text: 'Car labels, registration and check-in sheets, worker assignments.', icon: Printer, perm: 'checkin.drivers' },
      { to: 'audit', label: 'Audit', text: 'Who changed what, and a printable run report.', icon: ScrollText, perm: 'audit.view' },
      { to: 'pins', label: 'Worker PINs', text: 'Phone logins for event-day volunteers.', icon: KeyRound, perm: 'events.manage' },
    ],
  },
];

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<import('../../api/events.js').EventCounts>} */
const counts = ref({ registered: 0, checkedIn: 0, teched: 0, paid: 0 });
/** @type {import('vue').Ref<import('../../api/events.js').MultiDay | null>} */
const multiDay = ref(null);

async function load() {
  loading.value = true;
  error.value = '';
  event.value = null;
  try {
    await clubs.load();
    const res = await eventsApi.getEvent(Number(route.params.id));
    if (res.event.clubId !== club.value?.id) return;
    event.value = res.event;
    counts.value = res.counts;
    multiDay.value = res.multiDay ?? null;
    Object.assign(sessionForm, {
      session: String(res.event.currentSession),
      runGroupId: res.event.currentRunGroupId === null ? '' : String(res.event.currentRunGroupId),
    });
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(() => [route.params.clubShort, route.params.id], load);

/** @param {import('../../../../server/src/auth/permissions.js').Permission} permission */
const may = (permission) =>
  event.value ? auth.can(permission, { clubId: event.value.clubId, eventId: event.value.id }) : false;

const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);

// The demo club's event of the day gets the demo timer.
const demo = useDemoStore();
onMounted(() => demo.load().catch(() => {}));
const demoTimerShown = computed(
  () =>
    event.value !== null &&
    demo.club?.todayEventId === event.value.id &&
    may('timing.manage'),
);
const tileGroups = computed(() =>
  TILE_GROUPS.map((g) => ({
    ...g,
    tiles: g.tiles.filter(
      (t) => !t.perm || may(/** @type {import('../../../../server/src/auth/permissions.js').Permission} */ (t.perm)),
    ),
  })),
);
/** The counters, each but "registered" with a bar of how many of the registered drivers. */
const counterList = computed(() => {
  const { registered, checkedIn, teched, paid } = counts.value;
  /** @param {string} key @param {number} value @param {string} label @param {boolean} of */
  const row = (key, value, label, of) => ({
    key,
    value,
    label,
    of,
    percent: registered > 0 ? Math.round((Math.min(value, registered) / registered) * 100) : 0,
  });
  return [
    row('registered', registered, 'registered', false),
    row('checkedIn', checkedIn, 'checked in', true),
    row('teched', teched, 'teched', true),
    row('paid', paid, 'paid', true),
  ];
});
const runningGroup = computed(
  () => event.value?.runGroups?.find((g) => g.id === event.value?.currentRunGroupId) ?? null,
);

// Session and run group on course now.
const sessionForm = reactive({ session: '1', runGroupId: '' });
const sessionOptions = computed(() =>
  Array.from({ length: event.value?.sessions ?? 1 }, (_, i) => ({
    value: String(i + 1),
    label: `Session ${i + 1}`,
  })),
);
const groupOptions = computed(() => [
  { value: '', label: 'No run group' },
  ...(event.value?.runGroups ?? []).map((g) => ({ value: String(g.id), label: g.name })),
]);
const busy = ref(false);
async function saveSession() {
  const current = event.value;
  if (!current) return;
  busy.value = true;
  try {
    const res = await eventsApi.setSession(
      current.id,
      Number(sessionForm.session),
      sessionForm.runGroupId === '' ? null : Number(sessionForm.runGroupId),
    );
    event.value = res.event;
    toasts.success('Now running updated');
  } catch (err) {
    toasts.error(err);
  } finally {
    busy.value = false;
  }
}

async function toggleLive() {
  const current = event.value;
  if (!current) return;
  busy.value = true;
  try {
    if (current.isLive) {
      event.value = (await eventsApi.endLive(current.id)).event;
      toasts.success(`${current.name} is no longer live`);
      return;
    }
    try {
      event.value = (await eventsApi.goLive(current.id)).event;
    } catch (err) {
      // Another event is live. Offer to switch when the server says we may.
      if (!(err instanceof ApiError && err.fields?.canReplace === 'yes')) throw err;
      const ok = await confirm.ask({
        title: 'Switch the live event?',
        message: `${err.message} Timing hardware will feed ${current.name} from now on.`,
        confirmLabel: 'Go live',
      });
      if (!ok) return;
      event.value = (await eventsApi.goLive(current.id, true)).event;
    }
    toasts.success(`${current.name} is live`);
  } catch (err) {
    toasts.error(err);
  } finally {
    busy.value = false;
  }
}

// Multi-day events (phase-14): the other days, and Add next day from the last one.
const otherDays = computed(() =>
  (multiDay.value?.days ?? []).filter((d) => d.eventId !== event.value?.id),
);
const canAddDay = computed(
  () =>
    may('events.manage') &&
    (multiDay.value === null || multiDay.value.days.at(-1)?.eventId === event.value?.id),
);
const nextDayOpen = ref(false);
const nextDayForm = reactive({ name: '', date: '', multiDayName: '', carryEntries: true });
/** @type {import('vue').Ref<Record<string, string>>} */
const nextDayErrors = ref({});
function openNextDay() {
  if (!event.value) return;
  Object.assign(nextDayForm, nextDayDefaults(event.value, multiDay.value), {
    carryEntries: counts.value.registered > 0,
  });
  nextDayErrors.value = {};
  nextDayOpen.value = true;
}
async function saveNextDay() {
  const current = event.value;
  if (!current) return;
  busy.value = true;
  nextDayErrors.value = {};
  try {
    const res = await eventsApi.addNextDay(current.id, {
      name: nextDayForm.name.trim() || undefined,
      date: nextDayForm.date || undefined,
      multiDayName: multiDay.value ? undefined : nextDayForm.multiDayName.trim() || undefined,
      carryEntries: nextDayForm.carryEntries,
    });
    nextDayOpen.value = false;
    toasts.success(
      res.carried
        ? `${res.event.name} added with ${res.carried.created} entries`
        : `${res.event.name} added`,
    );
    await router.push(`/c/${route.params.clubShort}/events/${res.event.id}`);
  } catch (err) {
    if (err instanceof ApiError && err.fields) nextDayErrors.value = err.fields;
    else toasts.error(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="event-home">
    <p v-if="club"><RouterLink :to="`/c/${club.shortName}`">← {{ club.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <section class="card hero" :class="{ 'is-live': event.isLive }" aria-labelledby="event-title">
        <div class="hero-head">
          <div>
            <h1 id="event-title">{{ event.name }}</h1>
            <p class="muted">
              {{ formatEventDate(event.date) }}<template v-if="event.locationName"> · {{ event.locationName }}</template>
              <span v-if="event.isLive" class="live"><Radio :size="16" aria-hidden="true" /> Live</span>
            </p>
            <p v-if="multiDay" class="days" data-testid="multi-day">
              Day {{ event.dayNumber }} of {{ multiDay.name }}<template v-for="d in otherDays" :key="d.eventId">
                · <RouterLink :to="`/c/${route.params.clubShort}/events/${d.eventId}`">Day {{ d.dayNumber }}, {{ formatEventDate(d.date) }}</RouterLink>
              </template>
            </p>
          </div>
          <div v-if="may('events.manage')" class="hero-actions">
            <RouterLink class="btn" :to="`${base}/setup`"><Settings :size="18" aria-hidden="true" /> Event setup</RouterLink>
            <button v-if="canAddDay" class="btn" type="button" :disabled="busy" @click="openNextDay">
              <CalendarPlus :size="18" aria-hidden="true" /> Add next day
            </button>
            <button class="btn" :class="event.isLive ? '' : 'btn-primary'" type="button" :disabled="busy" @click="toggleLive">
              <Radio :size="18" aria-hidden="true" /> {{ event.isLive ? 'End live' : 'Go live' }}
            </button>
          </div>
        </div>

        <div class="now-row">
          <p class="now" data-testid="now-running">
            Now running: Session {{ event.currentSession }} of {{ event.sessions }}<template v-if="runningGroup">
              ·
              <span class="group"><span class="dot" :style="{ background: runningGroup.color }" aria-hidden="true" />{{ runningGroup.name }}</span>
            </template>
          </p>
          <form v-if="may('timing.manage')" class="session" @submit.prevent="saveSession">
            <SelectField v-model="sessionForm.session" label="Session" :options="sessionOptions" />
            <SelectField v-model="sessionForm.runGroupId" label="Run group on course" :options="groupOptions" />
            <button class="btn btn-primary" type="submit" :disabled="busy">Update</button>
          </form>
        </div>

        <ul class="counters" data-testid="event-counters">
          <li v-for="c in counterList" :key="c.key">
            <span><strong>{{ c.value }}</strong> {{ c.label }}</span>
            <span v-if="c.of" class="bar" aria-hidden="true"><span class="fill" :style="{ width: `${c.percent}%` }" /></span>
          </li>
        </ul>
      </section>

      <div class="eh-grid">
        <div class="eh-main">
          <template v-for="group in tileGroups" :key="group.key">
            <section v-if="group.tiles.length > 0" :aria-labelledby="`tiles-${group.key}`">
              <h2 :id="`tiles-${group.key}`">{{ group.title }}</h2>
              <ul class="tiles">
                <li v-for="tile in group.tiles" :key="tile.to" class="card tile">
                  <span class="tile-icon" aria-hidden="true"><component :is="tile.icon" :size="20" /></span>
                  <h3><RouterLink :to="`${base}/${tile.to}`">{{ tile.label }}</RouterLink></h3>
                  <p class="muted">{{ tile.text }}</p>
                </li>
              </ul>
            </section>
          </template>
        </div>

        <aside class="eh-side" aria-label="More for this event">
          <ul class="card quick">
            <li v-if="!auth.loggedIn">
              <RouterLink :to="`${base}/login`"><KeyRound :size="16" aria-hidden="true" /> Worker login with a PIN</RouterLink>
            </li>
            <li>
              <RouterLink :to="`${base}/runs`"><ListOrdered :size="16" aria-hidden="true" /> All runs</RouterLink>
            </li>
            <li v-if="event.hasCourseMap">
              <RouterLink :to="`${base}/course-map`"><MapIcon :size="16" aria-hidden="true" /> Course map</RouterLink>
            </li>
          </ul>
          <LiveSyncCard
            v-if="may('results.publish')"
            :event-id="event.id"
            :settings-path="club && auth.can('club.manage', { clubId: club.id }) ? `/c/${club.shortName}/admin/settings#live` : ''"
          />
          <UsbBackupLine v-if="auth.loggedIn" />
          <DemoTimerCard v-if="demoTimerShown" />
          <PhoneQrCard :path="base" title="Open this event on a phone" />
        </aside>
      </div>

      <AppDialog v-model:open="nextDayOpen" title="Add next day">
        <form class="form" novalidate @submit.prevent="saveNextDay">
          <p class="muted">
            A new event with this day’s setup: location, cone penalty, run limit, run groups and
            class run groups. The new day’s results page has the combined results, which add up
            each driver’s best from every day.
          </p>
          <FormField
            v-if="!multiDay"
            v-model="nextDayForm.multiDayName"
            label="Name of the whole event"
            hint="Shown above the combined results, for example Spring Doubleheader."
            :error="nextDayErrors.multiDayName"
          />
          <FormField v-model="nextDayForm.name" label="Next day’s name" :error="nextDayErrors.name" />
          <FormField v-model="nextDayForm.date" type="date" label="Date" :error="nextDayErrors.date" />
          <label class="check">
            <input v-model="nextDayForm.carryEntries" type="checkbox" />
            Carry over this day’s {{ counts.registered }} entries (paid and tech carry; check-in starts again)
          </label>
          <div class="form-actions">
            <button class="btn btn-primary" type="submit" :disabled="busy">Add day</button>
            <button class="btn" type="button" @click="nextDayOpen = false">Cancel</button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
.event-home {
  display: grid;
  gap: var(--space-4);
}
.hero {
  display: grid;
  gap: var(--space-3);
}
.hero.is-live {
  box-shadow: inset var(--space-1) 0 0 var(--color-danger);
}
.hero-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: flex-start;
  justify-content: space-between;
}
.hero-head h1 {
  font-size: var(--font-size-5);
}
.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.days {
  margin-top: var(--space-1);
}
.live {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  margin-left: var(--space-2);
  color: var(--color-danger);
  font-weight: 600;
}
.now-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: flex-end;
  justify-content: space-between;
}
.now {
  font-weight: 600;
}
.group {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}
.dot {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  border-radius: 50%;
}
.session {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: flex-end;
}
.counters {
  display: grid;
  gap: var(--space-2) var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
  padding: var(--space-3) 0 0;
  margin: 0;
  border-top: var(--border-width) solid var(--color-border-subtle);
  list-style: none;
}
.counters li {
  display: grid;
  gap: var(--space-1);
  color: var(--color-text-muted);
}
.counters strong {
  color: var(--color-text);
  font-size: var(--font-size-4);
  font-variant-numeric: tabular-nums;
}
.bar {
  display: block;
  height: var(--space-1);
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--color-surface-2);
}
.fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-ok);
}
.eh-grid {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}
.eh-main {
  display: grid;
  gap: var(--space-4);
}
.eh-main h2 {
  margin-bottom: var(--space-2);
  font-size: var(--font-size-3);
}
.tiles {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr));
  padding: 0;
  margin: 0;
  list-style: none;
}
.tile {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  align-content: start;
  padding: var(--space-3);
}
.tile-icon {
  display: grid;
  grid-row: span 2;
  place-items: center;
  width: var(--tap-target);
  height: var(--tap-target);
  border-radius: var(--radius-2);
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.tile h3 {
  font-size: var(--font-size-2);
}
.tile h3 a {
  color: var(--color-text);
  text-decoration: none;
}
/* The whole tile opens the screen, not only its title. */
.tile {
  position: relative;
}
.tile h3 a::after {
  position: absolute;
  inset: 0;
  content: '';
}
.tile:has(a:focus-visible) {
  outline: var(--focus-width) solid var(--color-focus);
  outline-offset: 2px;
}
.tile:hover {
  border-color: var(--color-accent);
}
.tile p {
  font-size: var(--font-size-1);
}
.eh-side {
  display: grid;
  gap: var(--space-3);
}
.quick a {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
}
.quick {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  margin: 0;
  list-style: none;
}
/* A laptop: the tiles take the width and the extras sit in a column beside them. */
@media (min-width: 75rem) {
  .eh-grid {
    grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
  }
  .eh-side {
    position: sticky;
    top: var(--space-3);
  }
}
</style>
