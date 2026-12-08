<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The hub of one event (rm's event_home): what's running now, the counters, and links to every
     event-day screen. Screens that later phases build show when they arrive. -->
<script setup>
import {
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
import { useRoute } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import DemoTimerCard from '../../components/DemoTimerCard.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import PhoneQrCard from '../../components/PhoneQrCard.vue';
import SelectField from '../../components/SelectField.vue';
import { formatEventDate } from '../../eventForm.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useDemoStore } from '../../stores/demo.js';
import { useToastsStore } from '../../stores/toasts.js';

const route = useRoute();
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

/** Event-day screens and the phase that builds each. */
</script>

<template>
  <section class="stack">
    <p v-if="club"><RouterLink :to="`/c/${club.shortName}`">← {{ club.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader :title="event.name">
        <template #description>
          {{ formatEventDate(event.date) }}<template v-if="event.locationName"> · {{ event.locationName }}</template>
          <span v-if="event.isLive" class="live"><Radio :size="16" aria-hidden="true" /> Live</span>
        </template>
        <template v-if="may('events.manage')" #actions>
          <RouterLink class="btn" :to="`${base}/setup`"><Settings :size="18" aria-hidden="true" /> Event setup</RouterLink>
          <button class="btn" :class="event.isLive ? '' : 'btn-primary'" type="button" :disabled="busy" @click="toggleLive">
            <Radio :size="18" aria-hidden="true" /> {{ event.isLive ? 'End live' : 'Go live' }}
          </button>
        </template>
      </PageHeader>

      <p v-if="!auth.loggedIn">
        <RouterLink :to="`${base}/login`"><KeyRound :size="16" aria-hidden="true" /> Worker login with a PIN</RouterLink>
      </p>

      <ul class="counters" data-testid="event-counters">
        <li class="card"><strong>{{ counts.registered }}</strong> registered</li>
        <li class="card"><strong>{{ counts.checkedIn }}</strong> checked in</li>
        <li class="card"><strong>{{ counts.teched }}</strong> teched</li>
        <li class="card"><strong>{{ counts.paid }}</strong> paid</li>
      </ul>

      <p class="now" data-testid="now-running">
        Now running: Session {{ event.currentSession }} of {{ event.sessions }}<template v-if="runningGroup">
          ·
          <span class="group"><span class="dot" :style="{ background: runningGroup.color }" aria-hidden="true" />{{ runningGroup.name }}</span>
        </template>
      </p>
      <p>
        <RouterLink :to="`${base}/runs`"><ListOrdered :size="16" aria-hidden="true" /> All runs</RouterLink>
      </p>
      <p v-if="event.hasCourseMap">
        <RouterLink :to="`${base}/course-map`"><MapIcon :size="16" aria-hidden="true" /> Course map</RouterLink>
      </p>

      <form v-if="may('timing.manage')" class="session card" @submit.prevent="saveSession">
        <SelectField v-model="sessionForm.session" label="Session" :options="sessionOptions" />
        <SelectField v-model="sessionForm.runGroupId" label="Run group on course" :options="groupOptions" />
        <button class="btn btn-primary" type="submit" :disabled="busy">Update</button>
      </form>

      <DemoTimerCard v-if="demoTimerShown" />

      <template v-if="may('registration.manage') || may('checkin.drivers') || may('events.manage') || may('audit.view')">
        <h2>Administration</h2>
        <ul class="sections">
          <li v-if="may('registration.manage')" class="card section">
            <ClipboardCheck :size="22" aria-hidden="true" />
            <h3><RouterLink :to="`${base}/registration`">Registration</RouterLink></h3>
            <p class="muted">Sign drivers up, numbers and classes.</p>
          </li>
          <li v-if="may('checkin.drivers')" class="card section">
            <UserCheck :size="22" aria-hidden="true" />
            <h3><RouterLink :to="`${base}/check-in`">Driver check-in</RouterLink></h3>
            <p class="muted">Check drivers in, mark them paid, fix cars and numbers.</p>
          </li>
          <li v-if="may('checkin.drivers')" class="card section">
            <Printer :size="22" aria-hidden="true" />
            <h3><RouterLink :to="`${base}/print`">Printables</RouterLink></h3>
            <p class="muted">Car labels, registration and check-in sheets, worker assignments.</p>
          </li>
          <li v-if="may('audit.view')" class="card section">
            <ScrollText :size="22" aria-hidden="true" />
            <h3><RouterLink :to="`${base}/audit`">Audit</RouterLink></h3>
            <p class="muted">Who changed what, and a printable run report.</p>
          </li>
          <li v-if="may('events.manage')" class="card section">
            <KeyRound :size="22" aria-hidden="true" />
            <h3><RouterLink :to="`${base}/pins`">Worker PINs</RouterLink></h3>
            <p class="muted">Phone logins for event-day volunteers.</p>
          </li>
        </ul>
      </template>

      <h2>Event roles</h2>
      <ul class="sections">
        <li v-if="may('checkin.workers')" class="card section">
          <Users :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/workers`">Worker Check-in</RouterLink></h3>
          <p class="muted">Who works which station, each session.</p>
        </li>
        <li v-if="may('timing.manage')" class="card section">
          <Timer :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/time-keeper`">Time Keeper</RouterLink></h3>
          <p class="muted">Queue, finished runs and fixes for timing mistakes.</p>
        </li>
        <li v-if="may('timing.manage')" class="card section">
          <TimerReset :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/manual-timer`">Manual Timer</RouterLink></h3>
          <p class="muted">A stopwatch that times cars when there is no timing hardware.</p>
        </li>
        <li v-if="may('timing.manage')" class="card section">
          <Clock :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/raw-times`">Raw times</RouterLink></h3>
          <p class="muted">Every time received, and the run it went to.</p>
        </li>
        <li v-if="may('cones.enter')" class="card section">
          <ClipboardList :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/cones`">Cone Counter</RouterLink></h3>
          <p class="muted">Enter cone calls and penalties from the course.</p>
        </li>
        <li v-if="may('queue.manage')" class="card section">
          <Flag :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/queue`">Car Queuer</RouterLink></h3>
          <p class="muted">Put cars in line for the start as they pull up.</p>
        </li>
        <li v-if="may('tech.inspect')" class="card section">
          <Wrench :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/tech`">Tech Inspector</RouterLink></h3>
          <p class="muted">Tick each car that passes tech.</p>
        </li>
      </ul>

      <h2>Results</h2>
      <ul class="sections">
        <li class="card section">
          <Trophy :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/results`">Live results</RouterLink></h3>
          <p class="muted">Class, PAX and overall results, live on any phone. No login needed.</p>
        </li>
        <li class="card section">
          <Megaphone :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/announcer`">Announcer</RouterLink></h3>
          <p class="muted">Every finish with places gained and gaps, plus who is on course and up next.</p>
        </li>
        <li class="card section">
          <Medal :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/leaderboard`">Event leaderboard</RouterLink></h3>
          <p class="muted">Class and PAX points this event earns, live as times come in.</p>
        </li>
        <li class="card section">
          <Printer :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/results/print`">Print and export</RouterLink></h3>
          <p class="muted">Results laid out for paper; organizers also download CSV and an HTML results page here.</p>
        </li>
        <li class="card section">
          <Car :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/on-course`">On course</RouterLink></h3>
          <p class="muted">Cars on course with running clocks, the newest finishes and who is at the start line.</p>
        </li>
        <li class="card section">
          <Gauge :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/chrono`">Chrono</RouterLink></h3>
          <p class="muted">Timer boxes for each car on course and every run with its splits, for the timing crew.</p>
        </li>
        <li class="card section">
          <Monitor :size="22" aria-hidden="true" />
          <h3><RouterLink :to="`${base}/timer-display`">Timer display</RouterLink></h3>
          <p class="muted">The last finish in huge type for a TV, with who is on course and up next.</p>
        </li>
      </ul>

      <PhoneQrCard :path="base" title="Open this event on a phone" />
    </template>
  </section>
</template>

<style scoped>
.live {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  margin-left: var(--space-2);
  color: var(--color-danger);
  font-weight: 600;
}
.counters {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
  padding: 0;
  margin: 0;
  list-style: none;
}
.counters strong {
  display: block;
  font-size: var(--font-size-4);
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
  gap: var(--space-3);
  align-items: flex-end;
  max-width: 40rem;
}
.sections {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
  padding: 0;
  list-style: none;
}
.section h3 {
  margin: var(--space-2) 0 var(--space-1);
  font-size: var(--font-size-3);
}
.section p {
  margin: 0;
}
.section .phase {
  margin-top: var(--space-2);
  font-size: var(--font-size-1);
  color: var(--color-text-muted);
}
</style>
