<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Raw times (phase-04b P4B.8; replaces rm's times and eventtimes pages): every time and button
     the timer, the manual timer or the Time Keeper sent, newest first, with the run each finish
     went to. A finish with no run (none was queued, or its run was deleted since: the link is
     cleared then) is marked, which helps sort out a missed or extra time.
     Read again whenever the course or the runs change. -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as timingApi from '../../api/timing.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { EVENTS } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { TIMER_KINDS, TIMER_SOURCES } from '../../runPages.js';
import { useClubsStore } from '../../stores/clubs.js';
import { CHRONO_MESSAGES, formatMs, RUNS_MESSAGES } from '../../timeKeeper.js';

const route = useRoute();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<import('../../api/timing.js').TimerEvent[]>} */
const items = ref([]);
/** Run numbers by run id, for the links. */
const runNumbers = ref(/** @type {Map<number, number>} */ (new Map()));
let loadCount = 0;
/** @type {(() => void)[]} */
let leaves = [];
/** @type {ReturnType<typeof setTimeout> | null} */
let refreshTimer = null;

const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);
const newestFirst = computed(() => [...items.value].reverse());
const unused = computed(
  () => items.value.filter((t) => t.kind === 'finish' && t.runId === null).length,
);

async function read() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const [{ items: got }, runs] = await Promise.all([
      timingApi.listTimerEvents(current.id),
      timingApi.listRuns(current.id, { limit: 1000 }),
    ]);
    if (mine !== loadCount) return;
    items.value = got;
    // Enough for the links; a run past the first 1,000 links without its number.
    runNumbers.value = new Map(runs.items.map((r) => [r.id, r.runNumber]));
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  }
}

/** Many messages can come at once (a finish changes runs and the course); read once. */
function readSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(read, 300);
}

async function load() {
  const mine = ++loadCount;
  for (const leave of leaves) leave();
  leaves = [];
  loading.value = true;
  error.value = '';
  event.value = null;
  items.value = [];
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
    await read();
    if (mine !== loadCount) return;
    const onError = (/** @type {string} */ code) => {
      error.value = code === 'forbidden' ? 'You can’t see this event’s raw times.' : 'Live updates stopped.';
    };
    leaves = [
      joinStream(got.id, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
        onInit: readSoon,
        onMessage: readSoon,
        onError,
      }),
      joinStream(got.id, 'runs', EVENTS.RUNS_INIT, RUNS_MESSAGES, {
        onInit: readSoon,
        onMessage: readSoon,
        onError,
      }),
    ];
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  loadCount++;
  for (const leave of leaves) leave();
  if (refreshTimer) clearTimeout(refreshTimer);
});
watch(() => route.params.id, load);
</script>

<template>
  <section class="stack raw-page console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader
        title="Raw times"
        description="Every time and button press received, newest first: a backup for when a run was deleted or a time needs checking."
      />
      <p v-if="unused > 0" class="muted" data-testid="unused-count">{{ unused }} finish {{ unused === 1 ? 'time has' : 'times have' }} no run: none was queued, or the run was deleted since.</p>

      <div class="table-wrap">
        <table class="raw" data-testid="raw-times">
          <thead>
            <tr>
              <th scope="col" class="at">At</th>
              <th scope="col">What</th>
              <th scope="col">From</th>
              <th scope="col" class="num">Time</th>
              <th scope="col">Run</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in newestFirst" :key="t.id" :class="{ unused: t.kind === 'finish' && t.runId === null }">
              <td class="at">{{ new Date(t.at).toLocaleTimeString() }}</td>
              <td>{{ TIMER_KINDS[t.kind] ?? t.kind }}</td>
              <td>{{ TIMER_SOURCES[t.source] ?? t.source }}</td>
              <td class="num">{{ t.rawMs === null ? '' : formatMs(t.rawMs) }}</td>
              <td>
                <RouterLink v-if="t.runId !== null" :to="`${base}/runs/${t.runId}`">
                  {{ runNumbers.has(t.runId) ? `Run ${runNumbers.get(t.runId)}` : 'Run' }}
                </RouterLink>
                <span v-else-if="t.kind === 'finish'">No run</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="items.length === 0" class="muted">Nothing received yet.</p>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 10: from a tablet up the page fits the window and only the list scrolls, under
   a header row that stays in view. */
.table-wrap {
  position: relative;
  overflow-x: auto;
}
@media (min-width: 40rem) {
  .raw-page {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .table-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
}
.raw thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-bg);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.raw .at {
  width: 1%;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.raw {
  width: 100%;
  /* Five short columns read better close together than spread across a laptop. */
  max-width: 56rem;
  border-collapse: collapse;
}
.raw th,
.raw td {
  padding: var(--space-1) var(--space-3) var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border-subtle);
  text-align: left;
}
.raw .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.unused td {
  background: var(--color-warn-soft);
  font-weight: 600;
}
</style>
