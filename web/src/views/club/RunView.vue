<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- One run (phase-04b P4B.8; replaces rm's run page): everything about it, live. Anyone can open
     it. Fixes (driver, time, cones, delete) are made on the Time Keeper console, linked here for
     those who may. -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { stationLabel } from '../../coneCounter.js';
import { EVENTS } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { entryCarText } from '../../registration.js';
import { resultText } from '../../runPages.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import { formatMs, RUNS_MESSAGES } from '../../timeKeeper.js';

/** @typedef {import('../../runPages.js').ListRun} ListRun */

const route = useRoute();
const clubs = useClubsStore();
const auth = useAuthStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<ListRun | null>} */
const run = ref(null);
/** @type {import('vue').Ref<any>} */
const entry = ref(null);
const gone = ref(false);
let loadCount = 0;
/** @type {(() => void) | null} */
let leave = null;

const runId = computed(() => Number(route.params.runId));
const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);
const group = computed(
  () => event.value?.runGroups?.find((g) => g.id === run.value?.runGroupId) ?? null,
);
const mayFix = computed(() =>
  event.value
    ? auth.can('timing.manage', { clubId: event.value.clubId, eventId: event.value.id })
    : false,
);

/** Reads can overlap (a cone call, then a delete); only the newest one may change the page. */
let readCount = 0;

async function readRun() {
  const mine = loadCount;
  const read = ++readCount;
  const current = () => mine === loadCount && read === readCount;
  try {
    const { run: got } = await timingApi.getRun(runId.value);
    if (!current()) return;
    // The driver too, each time: a registrar may have changed the class or number since.
    const { items } = await participantsApi.listParticipants(got.eventId);
    if (!current()) return;
    entry.value = items.find((p) => p.id === got.participantId) ?? null;
    run.value = got;
    gone.value = false;
  } catch (err) {
    if (!current()) return;
    if (err instanceof ApiError && err.status === 404) {
      run.value = null;
      gone.value = true;
    } else error.value = err instanceof Error ? err.message : String(err);
  }
}

async function load() {
  const mine = ++loadCount;
  leave?.();
  leave = null;
  loading.value = true;
  error.value = '';
  event.value = null;
  run.value = null;
  entry.value = null;
  gone.value = false;
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
    await readRun();
    if (mine !== loadCount) return;
    if (run.value && run.value.eventId !== got.id) {
      run.value = null;
      gone.value = true;
      return;
    }
    leave = joinStream(got.id, 'runs', EVENTS.RUNS_INIT, RUNS_MESSAGES, {
      onInit: () => readRun(),
      onMessage: (name, m) => {
        if (name === EVENTS.RUNS_REMOVE) {
          // Back in the queue after a reset finish, or deleted.
          if (m.ids.includes(runId.value)) readRun();
          return;
        }
        const mineNow = m.items.find((/** @type {ListRun} */ r) => r.id === runId.value);
        if (mineNow) readRun();
      },
      onError: () => {
        error.value = 'Live updates stopped.';
      },
    });
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  loadCount++;
  leave?.();
});
watch(() => [route.params.id, route.params.runId], load);

/** @param {number} rank */
const rankText = (rank) => (rank > 0 ? String(rank) : '—');
</script>

<template>
  <section class="stack detail">
    <p v-if="club && event"><RouterLink :to="`${base}/runs`">← All runs</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />
    <EmptyState v-else-if="gone || !run" title="No run here" text="This run doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader :title="`Run ${run.runNumber}`" :description="event.name">
        <template v-if="mayFix" #actions>
          <RouterLink class="btn" :to="`${base}/time-keeper`">Fix on the Time Keeper console</RouterLink>
        </template>
      </PageHeader>

      <p v-if="run.status === 'Q'" class="alert" role="status">This car is back in the queue; its run has no time yet.</p>

      <div class="run-grid" data-testid="run-detail">
        <div class="card run-hero">
          <p class="who">
            <strong class="car">#{{ entry?.carNumber ?? '?' }}</strong>
            {{ entry?.firstName }} {{ entry?.lastName }}
            <span class="muted">{{ entry?.className }}</span>
          </p>
          <!-- A car back in the queue has zeros for times: show none rather than 0.000. -->
          <p v-if="run.status === 'Q'" class="big muted">No time yet</p>
          <p v-else-if="run.penalty" class="big penalty">{{ resultText(run) }}</p>
          <p v-else class="big time">{{ formatMs(run.totalMs) }}</p>
          <ul class="stats">
            <li><span class="label">Raw</span><strong class="time">{{ run.status === 'Q' ? '—' : formatMs(run.rawMs) }}</strong></li>
            <li><span class="label">Cones</span><strong>{{ run.cones }}</strong></li>
            <li><span class="label">PAX</span><strong class="time">{{ run.penalty || run.status === 'Q' ? '—' : formatMs(run.paxMs) }}</strong></li>
            <li><span class="label">Class place</span><strong>{{ rankText(run.rankClass) }}</strong></li>
          </ul>
        </div>

        <dl class="card facts">
          <dt>Driver</dt>
          <dd>#{{ entry?.carNumber ?? '?' }} {{ entry?.firstName }} {{ entry?.lastName }}</dd>
          <dt>Class</dt>
          <dd>{{ entry?.className }}</dd>
          <template v-if="entry && entryCarText(entry)">
            <dt>Car</dt>
            <dd>{{ entryCarText(entry) }}</dd>
          </template>
          <dt>Driver’s run</dt>
          <dd>{{ run.driverRunNumber }}</dd>
          <template v-if="group">
            <dt>Run group</dt>
            <dd><span class="dot" :style="{ background: group.color }" aria-hidden="true" />{{ group.name }}</dd>
          </template>
          <dt>Raw time</dt>
          <dd class="time">{{ run.status === 'Q' ? '—' : formatMs(run.rawMs) }}</dd>
          <template v-if="run.splits.length > 0">
            <dt>Splits</dt>
            <dd>{{ run.splits.map(formatMs).join(' · ') }}</dd>
          </template>
          <dt>Cones</dt>
          <dd>
            {{ run.cones }}
            <span v-if="run.coneHits.length > 0" class="muted">({{ run.coneHits.map((h) => `${stationLabel(h.station)}: ${h.cones}`).join(', ') }})</span>
          </dd>
          <dt>Result</dt>
          <dd :class="{ penalty: run.penalty !== '' }">{{ run.penalty ? resultText(run) : 'No penalty' }}</dd>
          <dt>Total time</dt>
          <dd class="time">{{ run.penalty || run.status === 'Q' ? '—' : formatMs(run.totalMs) }}</dd>
          <dt>PAX time</dt>
          <dd class="time">{{ run.penalty || run.status === 'Q' ? '—' : formatMs(run.paxMs) }}</dd>
          <dt>Place after this run</dt>
          <dd>Class {{ rankText(run.rankClass) }} · PAX {{ rankText(run.rankPax) }} · Overall {{ rankText(run.rankOverall) }}</dd>
          <template v-if="run.finishedAt">
            <dt>Finished at</dt>
            <dd>{{ new Date(run.finishedAt).toLocaleTimeString() }}</dd>
          </template>
        </dl>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 18: the run's result first in big type, with the numbers a driver asks about
   under it, and every detail in a card beside it on a laptop. */
.detail {
  max-width: 64rem;
}
.run-grid {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}
@media (min-width: 60rem) {
  .run-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}
.run-hero {
  display: grid;
  gap: var(--space-3);
}
.run-hero p {
  margin: 0;
}
.who {
  font-size: var(--font-size-3);
}
.car {
  margin-right: var(--space-1);
}
.big {
  font-size: var(--font-size-6);
  line-height: 1.1;
}
.stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
@media (min-width: 30rem) {
  .stats {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.stats li {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.stats .label {
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
}
.facts dt {
  font-weight: 600;
}
.facts dd {
  margin: 0;
}
.time {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.penalty {
  color: var(--color-danger);
  font-weight: 600;
}
.dot {
  display: inline-block;
  width: 0.75rem;
  height: 0.75rem;
  margin-right: var(--space-1);
  border-radius: 50%;
}
</style>
