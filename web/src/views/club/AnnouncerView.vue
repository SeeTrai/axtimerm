<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Announcer (phase 6, P6.3; replaces rm's announcer page). Public. A feed of finishes, newest
  first: driver, car, class, time, cones, class place after the run and how it moved, time cut
  from their best, and the gap to the class leader. Beside it, who is on course and up next. Tap
  a driver for their whole event.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  courseView,
  feedItems,
  leaderGapText,
  moveLabel,
  moveText,
  timeOffText,
} from '../../announcer.js';
import * as eventsApi from '../../api/events.js';
import { QUEUE_MESSAGES } from '../../carQueuer.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import ResultsTable from '../../components/ResultsTable.vue';
import RunGroupBadge from '../../components/RunGroupBadge.vue';
import TimeCell from '../../components/TimeCell.vue';
import TtodCard from '../../components/TtodCard.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import { useEventResults } from '../../composables/useEventResults.js';
import { useSeasonRanks } from '../../composables/useSeasonRanks.js';
import { EVENTS, useConnectionStatus } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { bestRunId, bestText, classGroups, runsByDriver, statCards } from '../../results.js';
import { seasonRankText } from '../../standings.js';
import { useClubsStore } from '../../stores/clubs.js';
import { CHRONO_MESSAGES } from '../../timeKeeper.js';

/** @typedef {import('../../announcer.js').AnnouncedRun} AnnouncedRun */
/** @typedef {import('../../results.js').ResultItem} ResultItem */
/** @typedef {{ id: number, participantId: number, driverRunNumber: number, driver: { carNumber: string, firstName: string, lastName: string, className: string, runGroupId: number | null } }} QueueItem */

const route = useRoute();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
const eventId = computed(() => event.value?.id ?? null);
let loadCount = 0;

/** @param {string} code */
const showError = (code) => {
  error.value = code === 'forbidden' ? 'You can’t see this event.' : code;
};
const { items: results, stats } = useEventResults(eventId, { onError: showError });
const { runs } = useAllRuns(eventId, { onError: showError });
const { ranks: seasonRanks, refresh: refreshSeasonRanks } = useSeasonRanks(eventId);
const { status } = useConnectionStatus();

/** @type {import('vue').Ref<QueueItem[]>} */
const queue = ref([]);
const onCourseCount = ref(0);
/** @type {(() => void)[]} */
let leaves = [];
watch(
  eventId,
  (id) => {
    for (const leave of leaves) leave();
    leaves = [];
    queue.value = [];
    onCourseCount.value = 0;
    if (id === null) return;
    leaves = [
      joinStream(id, 'queue', EVENTS.QUEUE_INIT, QUEUE_MESSAGES, {
        onInit: (s) => {
          queue.value = s.items;
        },
        onMessage: (_name, m) => {
          queue.value = m.items;
        },
        onError: showError,
      }),
      joinStream(id, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
        onInit: (s) => {
          onCourseCount.value = s.onCourse.length;
        },
        onMessage: (_name, m) => {
          onCourseCount.value = m.onCourse.length;
        },
        onError: showError,
      }),
    ];
  },
  { immediate: true },
);

const feed = computed(() => feedItems(/** @type {AnnouncedRun[]} */ (/** @type {unknown} */ (runs.value)), results.value));
const course = computed(() => courseView(queue.value, onCourseCount.value));
const runGroups = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const driverRuns = computed(() => runsByDriver(/** @type {any} */ (runs.value)));
const cards = computed(() => statCards(stats.value, results.value));
const resultsById = computed(() => new Map(results.value.map((p) => [p.id, p])));
// The oldest car on course finishes next: what it has done so far, for the call before it lands.
const nextToFinish = computed(() => {
  const first = course.value.onCourse[0];
  return first ? (resultsById.value.get(first.participantId) ?? null) : null;
});
const nextRuns = computed(() => driverRuns.value.get(nextToFinish.value?.id ?? -1) ?? []);

// Class standings, opened from the class list.
const groups = computed(() => classGroups(results.value));
/** @type {import('vue').Ref<string | null>} */
const shownClass = ref(null);
const shownGroup = computed(() => groups.value.find((g) => g.key === shownClass.value) ?? null);
const classOpen = computed({
  get: () => shownClass.value !== null,
  set: (open) => {
    if (!open) shownClass.value = null;
  },
});
/** @type {import('vue').Ref<Set<number>>} */
const openRows = ref(new Set());
/** @param {number} id */
function toggleRow(id) {
  const next = new Set(openRows.value);
  if (next.has(id)) next.delete(id);
  else {
    next.add(id);
    refreshSeasonRanks();
  }
  openRows.value = next;
}

// One driver's whole event.
/** @type {import('vue').Ref<number | null>} */
const shownId = ref(null);
const shown = computed(() => results.value.find((p) => p.id === shownId.value) ?? null);
const shownRuns = computed(
  () => /** @type {AnnouncedRun[]} */ (driverRuns.value.get(shownId.value ?? -1) ?? []),
);
const shownSeason = computed(() => seasonRankText(seasonRanks.value.get(shownId.value ?? -1)));
watch(shownId, (id) => {
  if (id !== null) refreshSeasonRanks();
});
const shownBest = computed(() => (shown.value ? bestRunId(shownRuns.value, shown.value.bestMs) : null));
const dialogOpen = computed({
  get: () => shownId.value !== null,
  set: (open) => {
    if (!open) shownId.value = null;
  },
});

/** @param {ResultItem | null} p */
const who = (p) => (p ? `#${p.carNumber} ${p.firstName} ${p.lastName}` : 'Unknown driver');

async function load() {
  const mine = ++loadCount;
  loading.value = true;
  error.value = '';
  event.value = null;
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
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
});
watch(() => route.params.id, load);
</script>

<template>
  <section class="stack announcer console-fill">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Announcer" :description="event.name" />
      <p v-if="status !== 'connected'" class="alert" role="status">Reconnecting… new finishes appear when the connection is back.</p>
      <div v-if="cards.length > 0" class="ttod" data-testid="announcer-ttod">
        <TtodCard v-for="card in cards" :key="card.key" :card="card" />
      </div>

      <div class="columns">
        <section class="column feed-column" aria-labelledby="feed-title">
          <h2 id="feed-title">Finishes</h2>
          <ol class="feed" data-testid="announcer-feed">
            <li v-for="item in feed" :key="item.run.id" class="card finish" :data-run="item.run.runNumber">
              <div class="headline">
                <button class="btn btn-link who" type="button" @click="shownId = item.run.participantId">
                  <strong>#{{ item.driver?.carNumber ?? '?' }}</strong> {{ item.driver?.firstName }} {{ item.driver?.lastName }}
                </button>
                <span class="muted">{{ item.driver?.className }} · run {{ item.run.driverRunNumber || '–' }}</span>
                <TimeCell class="big-time" :run="item.run" />
              </div>
              <p v-if="!item.run.penalty && item.run.rankClass > 0" class="facts">
                <span>
                  {{ item.run.rankClass === 1 ? 'Leads' : `P${item.run.rankClass} in` }} {{ item.group }}<template v-if="item.usesPax"> (PAX)</template>
                  <span v-if="moveText(item.run.rankClassChange)" class="move" :aria-label="moveLabel(item.run.rankClassChange)">{{ moveText(item.run.rankClassChange) }}</span>
                </span>
                <span v-if="timeOffText(item.run.timeOffBestMs)">{{ timeOffText(item.run.timeOffBestMs) }}</span>
                <span v-if="leaderGapText(item)" class="muted">{{ leaderGapText(item) }}</span>
                <span class="muted">Overall P{{ item.run.rankOverall }}<template v-if="item.run.rankPax"> · PAX P{{ item.run.rankPax }}</template></span>
              </p>
            </li>
          </ol>
          <p v-if="feed.length === 0" class="muted">No finishes yet.</p>
        </section>

        <aside class="column" aria-labelledby="course-title">
          <section v-if="nextToFinish" class="card next" aria-labelledby="next-title" data-testid="announcer-next">
            <h2 id="next-title">Next to finish</h2>
            <p>
              <button class="btn btn-link who" type="button" @click="shownId = nextToFinish.id">{{ who(nextToFinish) }}</button>
              <span class="muted next-class">{{ nextToFinish.className }}</span>
            </p>
            <p v-if="nextToFinish.bestMs > 0">
              Best {{ bestText(nextToFinish.bestMs) }} · P{{ nextToFinish.rankClass }} in class · P{{ nextToFinish.rankOverall }} overall<template v-if="nextToFinish.rankPax"> · P{{ nextToFinish.rankPax }} PAX</template>
            </p>
            <p v-else class="muted">No time yet: first clean run sets their best.</p>
            <p v-if="nextRuns.length > 0" class="runs-line">
              <TimeCell v-for="r in nextRuns" :key="r.id" :run="r" :best="r.id === bestRunId(nextRuns, nextToFinish.bestMs)" />
            </p>
          </section>
          <section class="card side-card" aria-labelledby="course-title">
            <h2 id="course-title">On course now</h2>
            <ol class="list" data-testid="announcer-on-course">
              <li v-for="q in course.onCourse" :key="q.id">
                <strong>#{{ q.driver.carNumber }}</strong> {{ q.driver.firstName }} {{ q.driver.lastName }}
                <span class="muted small">{{ q.driver.className }}<template v-if="q.driver.runGroupId !== null"> · <RunGroupBadge :group="runGroups.get(q.driver.runGroupId) ?? null" /></template></span>
              </li>
            </ol>
            <p v-if="course.onCourse.length === 0" class="muted">Nobody on course.</p>
          </section>
          <section class="card side-card" aria-labelledby="up-next-title">
            <h2 id="up-next-title">Up next</h2>
            <ol class="list" data-testid="announcer-up-next">
              <li v-for="q in course.upNext" :key="q.id">
                <strong>#{{ q.driver.carNumber }}</strong> {{ q.driver.firstName }} {{ q.driver.lastName }}
                <span class="muted small">{{ q.driver.className }} · run {{ q.driverRunNumber || '–' }}</span>
              </li>
            </ol>
            <p v-if="course.upNext.length === 0" class="muted">Nobody queued.</p>
          </section>
          <section class="card side-card" aria-labelledby="classes-title">
            <h2 id="classes-title">Class standings</h2>
            <div class="class-list" data-testid="announcer-classes">
              <button v-for="g in groups" :key="g.key" class="btn" type="button" @click="shownClass = g.key">
                {{ g.label }} <span class="muted small">({{ g.drivers.length }})</span>
              </button>
            </div>
          </section>
        </aside>
      </div>

      <AppDialog v-model:open="classOpen" :title="shownGroup ? `${shownGroup.label} standings` : 'Class standings'">
        <ResultsTable
          v-if="shownGroup"
          :drivers="shownGroup.drivers"
          :rank="shownGroup.usesPax ? 'classPax' : 'class'"
          :runs="driverRuns"
          :run-groups="runGroups"
          :open="openRows"
          :can-star="false"
          :label="`${shownGroup.label} standings`"
          :season-ranks="seasonRanks"
          @toggle="toggleRow"
        />
        <div class="form-actions">
          <button class="btn" type="button" @click="classOpen = false">Close</button>
        </div>
      </AppDialog>

      <AppDialog v-model:open="dialogOpen" :title="who(shown)">
        <div v-if="shown" class="stack" data-testid="announcer-driver">
          <p>
            {{ shown.className }} · best {{ bestText(shown.bestMs) }}
            <template v-if="shown.rankClass"> · P{{ shown.rankClass }} in class</template>
            <template v-if="shown.rankOverall"> · P{{ shown.rankOverall }} overall</template>
            <template v-if="shown.rankPax"> · P{{ shown.rankPax }} PAX</template>
          </p>
          <ol class="list">
            <li v-for="r in shownRuns" :key="r.id">
              <span class="muted small">Run {{ r.driverRunNumber || '–' }}</span>
              <TimeCell :run="r" :best="r.id === shownBest" />
              <span v-if="!r.penalty && r.rankClass" class="muted small"> · P{{ r.rankClass }} in class after it</span>
            </li>
          </ol>
          <p v-if="shownSeason" data-testid="announcer-season">{{ shownSeason }}</p>
          <div class="form-actions">
            <button class="btn" type="button" @click="dialogOpen = false">Close</button>
          </div>
        </div>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
/* From a tablet up the announcer's screen fits the window (UI redesign, step 13): the top
   times stay across the top, and the finishes and the course column scroll on their own, so a
   new finish never pushes the cars on course out of view. Phones keep one scrolling page with the
   course first. */
.columns {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: 1fr;
}
.columns aside {
  order: -1;
}
@media (min-width: 40rem) {
  .announcer {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .columns {
    flex: 1;
    min-height: 0;
    grid-template-columns: minmax(0, 2fr) minmax(16rem, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  .columns aside {
    order: 0;
  }
  .column {
    min-height: 0;
    overflow-y: auto;
    padding-right: var(--space-1);
  }
}
.columns aside {
  display: grid;
  gap: var(--space-3);
  align-content: start;
}
.side-card h2,
.next h2 {
  margin-bottom: var(--space-2);
  font-size: var(--font-size-3);
}
.next-class {
  margin-left: var(--space-2);
}
.feed {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.headline {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
}
.who {
  font-size: var(--font-size-3);
}
.big-time {
  margin-left: auto;
  font-size: var(--font-size-4);
}
.facts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin: var(--space-1) 0 0;
}
.move {
  margin-left: var(--space-1);
  font-weight: bold;
}
.ttod {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--space-2);
}
/* Phones: the top times are one strip to swipe, so the cars on course are in the first screen. */
@media (max-width: 39.99rem) {
  .ttod {
    grid-template-columns: none;
    grid-auto-flow: column;
    grid-auto-columns: minmax(9rem, 45%);
    overflow-x: auto;
    scroll-snap-type: x mandatory;
  }
  .ttod > * {
    scroll-snap-align: start;
  }
}
.next p {
  margin: var(--space-1) 0;
}
.runs-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.class-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.list {
  display: grid;
  gap: var(--space-1);
  padding-left: var(--space-4);
}
</style>
