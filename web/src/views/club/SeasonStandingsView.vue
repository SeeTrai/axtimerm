<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Season standings (phase-07 P7.3; replaces rm's leaderboard pages and its print/export). Public.
  The class board (grouped by class), the PAX board, or the ladies or rookie board (P7.4), as of the latest event or any event the
  visitor picks: rank and how it moved since the event before, total with drops, events, and
  every event's points, dropped ones struck through. Event columns scroll sideways on phones;
  the driver column stays put. Prints as it shows, and downloads as CSV. The race-day
  Leaderboard (`/events/:id/leaderboard`) opens this page as of that event. On the class board,
  class pills jump to one class and starred classes (this device only) come first.
-->
<script setup>
import { Download, Printer } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as seasonsApi from '../../api/seasons.js';
import { pickedClassOf, pinStarred } from '../../classPins.js';
import ClassPicker from '../../components/ClassPicker.vue';
import ClassStarButton from '../../components/ClassStarButton.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import { useStarredClasses } from '../../composables/useStarredClasses.js';
import { pointsText } from '../../leaderboard.js';
import {
  asOfOf,
  boardOf,
  classGroupsOf,
  eventCell,
  eventHeading,
  rankChangeOf,
  rulesText,
  visibleBoards,
} from '../../standings.js';
import { useClubsStore } from '../../stores/clubs.js';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const year = computed(() => Number(route.params.year));

const board = computed({
  get: () => boardOf(route.query.board),
  set: (value) =>
    router.replace({ query: { ...route.query, board: value === 'class' ? undefined : value } }),
});
const asOf = computed(() => asOfOf(route.query.asOf));
const asOfText = computed({
  get: () => (asOf.value === null ? '' : String(asOf.value)),
  set: (value) => router.replace({ query: { ...route.query, asOf: value || undefined } }),
});

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/seasons.js').Season | null>} */
const season = ref(null);
/** Every event of the season, for the "as of" picker. */
/** @type {import('vue').Ref<{ id: number, name: string, date: string }[]>} */
const seasonEvents = ref([]);
/** @type {import('vue').Ref<import('../../api/seasons.js').StandingsBoard | null>} */
const standings = ref(null);

let loadCount = 0;
async function loadSeason() {
  const mine = ++loadCount;
  loading.value = true;
  error.value = '';
  season.value = null;
  standings.value = null;
  try {
    await clubs.load();
    const target = club.value;
    if (mine !== loadCount || !target) return;
    const { items } = await seasonsApi.listSeasons(target.id);
    const found = items.find((s) => s.year === year.value) ?? null;
    if (mine !== loadCount || !found) return;
    const { items: list } = await eventsApi.listEvents(target.id, { seasonId: found.id });
    if (mine !== loadCount) return;
    season.value = found;
    seasonEvents.value = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
    await loadBoard();
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

let boardCount = 0;
/**
 * Loads the board the address asks for. A failed load clears the table, so a board never shows
 * under a selection it doesn't belong to (or prints).
 * @param {{ quiet?: boolean }} [options] quiet: a background refresh keeps what's shown on failure.
 */
async function loadBoard({ quiet = false } = {}) {
  const s = season.value;
  if (!s) return;
  const mine = ++boardCount;
  try {
    const got = await seasonsApi.getStandings(s.id, { board: board.value, asOf: asOf.value });
    if (mine === boardCount) {
      standings.value = got;
      error.value = '';
    }
  } catch (err) {
    if (mine !== boardCount || quiet) return;
    standings.value = null;
    error.value = err instanceof Error ? err.message : String(err);
  }
}

watch([() => route.params.clubShort, year], loadSeason, { immediate: true });
watch([board, asOf], () => {
  error.value = '';
  standings.value = null;
  loadBoard();
});

// Standings change as events are scored or corrected: check again every minute while the page
// is in view, and when it comes back into view. One read is a few ms on the server.
const REFRESH_MS = 60_000;
/** @type {ReturnType<typeof setInterval> | undefined} */
let timer;
const refreshIfVisible = () => {
  if (document.visibilityState === 'visible' && standings.value) loadBoard({ quiet: true });
};
onMounted(() => {
  timer = setInterval(refreshIfVisible, REFRESH_MS);
  document.addEventListener('visibilitychange', refreshIfVisible);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', refreshIfVisible);
});

const { starred, toggle: toggleStar } = useStarredClasses(() => String(route.params.clubShort));
const classList = computed(() =>
  standings.value?.board === 'class'
    ? pinStarred(
        classGroupsOf(standings.value.entries).map((g) => ({ key: g.key, label: g.key, entries: g.entries })),
        starred.value,
      )
    : [],
);
const classKeys = computed(() => classList.value.map((g) => g.key));
// The class pill picked, kept in the address (?class=SS) so a TV can show one class.
const pickedClass = computed({
  get: () => pickedClassOf(route.query.class, classKeys.value),
  set: (value) => router.replace({ query: { ...route.query, class: value || undefined } }),
});
const groups = computed(() => {
  const s = standings.value;
  if (!s) return [];
  return s.board === 'class'
    ? classList.value.filter((g) => !pickedClass.value || g.key === pickedClass.value)
    : [{ key: s.board, label: boardLabel(s.board), entries: s.entries }];
});
const eventPointsHref = computed(() =>
  asOf.value !== null && club.value
    ? `/c/${club.value.shortName}/events/${asOf.value}/points${board.value === 'pax' ? '?board=pax' : ''}`
    : null,
);
const tabs = computed(() => visibleBoards(standings.value?.counts, board.value));
/** @param {string} key */
const boardLabel = (key) => tabs.value.find((b) => b.key === key)?.label ?? key;
const headings = computed(() => (standings.value?.events ?? []).map((e, i) => ({ ...eventHeading(e, i), id: e.id })));
const pickerOptions = computed(() => [
  { value: '', label: 'Latest event' },
  ...seasonEvents.value.map((e) => ({ value: String(e.id), label: `${e.date} ${e.name}` })),
]);
const csvUrl = computed(() =>
  season.value ? seasonsApi.standingsCsvUrl(season.value.id, board.value, asOf.value) : '',
);
const print = () => window.print();
</script>

<template>
  <section class="stack standings-page">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!season" title="No season here" :text="`This club has no ${year} season.`" />

    <template v-else>
      <PageHeader :title="`${season.year} season standings`" :back="club ? `/c/${club.shortName}` : ''" :back-label="club?.name ?? ''" />
      <p class="muted small" data-testid="rules">
        {{ rulesText(season, board) }}<template v-if="season.standingsTieRule === 'finishes'"> · Ties go to most wins, then most 2nds</template>
      </p>

      <div class="controls no-print">
        <div class="tabs" role="tablist" aria-label="Standings">
          <button
            v-for="b in tabs"
            :id="`standings-${b.key}`"
            :key="b.key"
            type="button"
            role="tab"
            class="tab"
            :aria-selected="board === b.key"
            aria-controls="standings-panel"
            @click="board = b.key"
          >{{ b.label }}</button>
        </div>
        <SelectField v-model="asOfText" label="As of" :options="pickerOptions" />
        <div class="actions">
          <button class="btn" type="button" :disabled="!standings" @click="print"><Printer :size="18" aria-hidden="true" /> Print</button>
          <a class="btn" :href="csvUrl" download data-testid="standings-csv"><Download :size="18" aria-hidden="true" /> CSV</a>
        </div>
      </div>

      <p v-if="asOf !== null && standings" class="print-only">As of {{ seasonEvents.find((e) => e.id === asOf)?.name }}</p>

      <div id="standings-panel" role="tabpanel" :aria-labelledby="`standings-${board}`">
        <p v-if="!standings && !error" class="muted">Loading standings…</p>
        <template v-else-if="!standings" />
        <EmptyState
          v-else-if="standings.entries.length === 0"
          title="No points yet"
          text="Standings appear once a counting event has results for club members."
        />
        <template v-else>
        <ClassPicker v-if="standings.board === 'class'" v-model="pickedClass" class="pills no-print" :classes="classKeys" :starred="starred" label="Show class" />
        <div class="groups">
        <section v-for="g in groups" :key="g.key" class="card group" :class="{ pinned: standings.board === 'class' && starred.includes(g.key) }" :aria-labelledby="`st-${g.key}`">
          <div class="group-head">
            <h2 :id="`st-${g.key}`">{{ g.label }} <span class="muted small">({{ g.entries.length }})</span></h2>
            <ClassStarButton v-if="standings.board === 'class'" class="no-print" :name="g.key" :starred="starred.includes(g.key)" @toggle="toggleStar" />
          </div>
          <div class="scroll">
            <table class="board" :data-board="g.key">
              <thead>
                <tr>
                  <th scope="col" class="num">Place</th>
                  <th scope="col" class="driver">Driver</th>
                  <th scope="col" class="num">Total</th>
                  <th scope="col" class="num">Events</th>
                  <th v-for="h in headings" :key="h.id" scope="col" class="num" :title="h.title">
                    {{ h.short }}<span class="muted small day">{{ h.day }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="e in g.entries" :key="`${e.memberId}-${e.classKey}`" :class="{ unqualified: !e.qualified }" :data-member="e.memberId">
                  <td class="num">
                    <strong>{{ e.rank }}</strong>
                    <span class="move small" :class="rankChangeOf(e).dir" :title="rankChangeOf(e).label">
                      <span aria-hidden="true">{{ rankChangeOf(e).text }}</span>
                      <span class="visually-hidden">{{ rankChangeOf(e).label }}</span>
                    </span>
                  </td>
                  <th scope="row" class="driver">
                    {{ e.name }}
                    <span v-if="!e.qualified" class="muted small note"><span class="visually-hidden">, </span>not yet qualified</span>
                  </th>
                  <td class="num total">{{ pointsText(e.totalWithDropsE3) }}</td>
                  <td class="num">{{ e.eventCount }}</td>
                  <td v-for="h in headings" :key="h.id" class="num">
                    <template v-if="eventCell(e, h.id)">
                      <s v-if="eventCell(e, h.id)?.dropped" class="muted">{{ eventCell(e, h.id)?.text }}<span class="visually-hidden"> (dropped)</span></s>
                      <template v-else>{{ eventCell(e, h.id)?.text }}</template>
                    </template>
                    <span v-else class="muted"><span aria-hidden="true">·</span><span class="visually-hidden">Not entered</span></span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        </div>
        </template>
      </div>
      <p v-if="eventPointsHref" class="no-print"><RouterLink :to="eventPointsHref" data-testid="event-points-link">Only this event’s points</RouterLink></p>
    </template>
  </section>
</template>

<style scoped>
.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
}
.actions {
  display: flex;
  gap: var(--space-2);
}
.tabs {
  display: flex;
  gap: var(--space-1);
  border-bottom: var(--border-width) solid var(--color-border);
}
.tab {
  flex: none;
  min-height: var(--tap-target);
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: var(--space-1) solid transparent;
  background: none;
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}
.tab[aria-selected='true'] {
  border-bottom-color: var(--color-accent);
  font-weight: bold;
}
/* Each class is a card; on a wide screen two classes sit side by side (UI redesign, step 14).
   Printing keeps one class after another. */
#standings-panel {
  margin-top: var(--space-3);
}
.groups {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 52rem), 1fr));
  align-items: start;
}
.pills {
  margin-bottom: var(--space-3);
}
.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-1);
}
.group h2 {
  margin: 0;
  font-size: var(--font-size-3);
}
/* A starred class stands out a little, as starred cars do on the results page. */
.group.pinned {
  box-shadow: inset var(--space-1) 0 0 var(--color-accent);
}
/* Event columns scroll sideways on a phone; the driver column stays in view. */
.scroll {
  overflow-x: auto;
}
.board {
  width: 100%;
  border-collapse: collapse;
}
.board th,
.board td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  font-weight: normal;
}
.board thead th {
  font-weight: bold;
}
.board .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.board .driver {
  position: sticky;
  left: 0;
  background: var(--color-surface);
  min-width: 8rem;
}
/* "Not yet qualified" goes on its own line under the name, so names don't break mid-way. */
.note {
  display: block;
}
.day {
  display: block;
  font-weight: normal;
}
.total {
  font-weight: bold;
}
.move {
  display: inline-block;
  min-width: 2.5em;
  margin-left: var(--space-1);
  text-align: left;
}
.move.up {
  color: var(--color-ok);
}
.move.down {
  color: var(--color-danger);
}
.move.new,
.move.same {
  color: var(--color-text-muted);
}
.print-only {
  display: none;
}
@media print {
  .no-print {
    display: none;
  }
  .print-only {
    display: block;
  }
  .scroll {
    overflow: visible;
  }
  .groups {
    display: block;
  }
  .group {
    padding: 0;
    border: 0;
  }
  .board tr {
    break-inside: avoid;
  }
}
</style>
