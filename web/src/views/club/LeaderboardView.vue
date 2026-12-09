<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Event leaderboard (phase 6, P6.5; the event half of rm's event_leaderboard). Public. The class
  and PAX points this event earned, live as times come in, from the season's points tables.
  The season standings as of this event are one link away (P7.3).
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as seasonsApi from '../../api/seasons.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useEventPage } from '../../composables/useEventPage.js';
import { useEventResults } from '../../composables/useEventResults.js';
import {
  BOARDS,
  boardOf,
  boardTimeText,
  classBoards,
  paxBoard,
  pointsAreSet,
  pointsText,
} from '../../leaderboard.js';

const route = useRoute();
const router = useRouter();
const { club, event, eventId, loading, error, showError } = useEventPage();
const { items, loaded } = useEventResults(eventId, { onError: showError });

const board = computed({
  get: () => boardOf(route.query.board),
  set: (value) =>
    router.replace({ query: { ...route.query, board: value === 'class' ? undefined : value } }),
});
const classes = computed(() => classBoards(items.value));
const pax = computed(() => paxBoard(items.value));
const tablesSet = computed(() => pointsAreSet(items.value));
// The season's year, for the link to its standings as of this event.
/** @type {import('vue').Ref<number | null>} */
const seasonYear = ref(null);
watch(
  event,
  async (e) => {
    seasonYear.value = null;
    if (!e) return;
    try {
      const { items } = await seasonsApi.listSeasons(e.clubId);
      if (event.value?.id === e.id) seasonYear.value = items.find((s) => s.id === e.seasonId)?.year ?? null;
    } catch {
      // Without the year the page just leaves the link out.
    }
  },
  { immediate: true },
);
const standingsHref = computed(() =>
  club.value && event.value && seasonYear.value
    ? `/c/${club.value.shortName}/seasons/${seasonYear.value}/standings?asOf=${event.value.id}${board.value === 'pax' ? '&board=pax' : ''}`
    : null,
);
/** @param {{ carNumber: string, firstName: string, lastName: string }} d */
const who = (d) => `#${d.carNumber} ${d.firstName} ${d.lastName}`;
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Event leaderboard" :description="event.name" />
      <p v-if="!event.countsForPoints" class="alert" role="status" data-testid="no-points">This event doesn’t count for season points. The points below show what each place would earn.</p>

      <p v-if="loaded && !tablesSet" class="alert" role="status" data-testid="no-tables">Every placed driver has 0 points so far. If that’s not expected, an organizer can check the season’s points tables on the season page.</p>

      <div class="tabs" role="tablist" aria-label="Points by">
        <button
          v-for="b in BOARDS"
          :id="`board-${b.key}`"
          :key="b.key"
          type="button"
          role="tab"
          class="tab"
          :aria-selected="board === b.key"
          aria-controls="board-panel"
          @click="board = b.key"
        >{{ b.label }}</button>
      </div>

      <div id="board-panel" role="tabpanel" :aria-labelledby="`board-${board}`">
        <p v-if="!loaded" class="muted">Loading points…</p>
        <EmptyState v-else-if="items.length === 0" title="No drivers yet" text="Points appear here as times come in." />
        <div v-else-if="board === 'class'" class="groups">
          <section v-for="g in classes" :key="g.key" class="card group" :aria-labelledby="`lb-${g.key}`">
            <h2 :id="`lb-${g.key}`">{{ g.label }}<span v-if="g.usesPax" class="muted small"> · PAX times</span></h2>
            <table class="board" :data-class="g.key">
              <thead>
                <tr>
                  <th scope="col" class="num">Place</th>
                  <th scope="col">Driver</th>
                  <th scope="col" class="num">{{ g.usesPax ? 'PAX time' : 'Best' }}</th>
                  <th scope="col" class="num">Points</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in g.rows" :key="r.driver.id">
                  <td class="num">{{ r.place || '—' }}</td>
                  <td>{{ who(r.driver) }}</td>
                  <td class="num">{{ boardTimeText(r.timeMs) }}</td>
                  <td class="num points">{{ r.place ? pointsText(r.pointsE3) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>
        <div v-else class="card pax-card">
          <table class="board" data-testid="pax-board">
            <thead>
              <tr>
                <th scope="col" class="num">Place</th>
                <th scope="col">Driver</th>
                <th scope="col">Class</th>
                <th scope="col" class="num">PAX time</th>
                <th scope="col" class="num">Points</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in pax" :key="r.driver.id">
                <td class="num">{{ r.place }}</td>
                <td>{{ who(r.driver) }}</td>
                <td>{{ r.driver.className }}</td>
                <td class="num">{{ boardTimeText(r.timeMs) }}</td>
                <td class="num points">{{ pointsText(r.pointsE3) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="pax.length === 0" class="muted">No PAX places yet.</p>
        </div>
      </div>
      <p v-if="standingsHref"><RouterLink :to="standingsHref" data-testid="season-standings-link">Season standings as of this event</RouterLink></p>
    </template>
  </section>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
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
/* Each class is a card, and the cards flow into columns: a laptop or TV shows several classes
   at once instead of one long list (UI redesign, step 14). */
#board-panel {
  margin-top: var(--space-3);
}
.groups {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr));
  align-items: start;
}
.group h2 {
  margin-bottom: var(--space-1);
  font-size: var(--font-size-3);
}
.pax-card {
  max-width: 56rem;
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
}
.board .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.points {
  font-weight: bold;
}
</style>
