<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!--
  Chrono (phase 6, P6.4; replaces rm's event_chrono). Public, for the timing crew: up to four
  timer boxes for the cars on course, oldest start first, each with its running clock, cones and
  penalty calls; then the newest runs with raw time, splits, cones and total as they finish.
  Splits arrive with the finish, so they show in the runs table.
-->
<script setup>
import { computed } from 'vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import TimeCell from '../../components/TimeCell.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import { useCourse } from '../../composables/useCourse.js';
import { useEventPage } from '../../composables/useEventPage.js';
import { useEventResults } from '../../composables/useEventResults.js';
import { useNow } from '../../composables/useNow.js';
import {
  clockText,
  courseCars,
  recentFinishes,
  runningMs,
  splitsText,
  totalText,
  withDrivers,
} from '../../displays.js';
import { useConnectionStatus } from '../../realtime/socket.js';
import { PENALTY_MARKS } from '../../results.js';
import { formatMs } from '../../timeKeeper.js';

/** Timer boxes on screen, as rm had. */
const BOXES = 4;

const { club, event, eventId, loading, error, showError } = useEventPage();
const { queue, starts, offset } = useCourse(eventId, { onError: showError });
const { runs } = useAllRuns(eventId, { onError: showError });
const { items: results } = useEventResults(eventId, { onError: showError });
const { status } = useConnectionStatus();
const now = useNow(100);

const drivers = computed(() => new Map(results.value.map((p) => [p.id, p])));
const cars = computed(() => courseCars(queue.value, starts.value));
const boxes = computed(() => cars.value.slice(0, BOXES));
const finishes = computed(() => withDrivers(recentFinishes(runs.value, 20), drivers.value));
const conePenaltyMs = computed(() => event.value?.conePenaltyMs ?? 2000);
/** Total time for every clean run; a penalty run has none. @param {{ rawMs: number, cones: number, penalty: string }} run */
const total = (run) =>
  totalText(run, conePenaltyMs.value, formatMs) ||
  (run.penalty || run.rawMs <= 0 ? '' : formatMs(run.rawMs));
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Chrono" :description="event.name" />
      <p v-if="status !== 'connected'" class="alert" role="status">Reconnecting… clocks and runs catch up when the connection is back.</p>

      <ol class="boxes" data-testid="chrono-boxes">
        <li v-for="n in BOXES" :key="n" class="card box" :class="{ idle: !boxes[n - 1] }">
          <template v-if="boxes[n - 1]">
            <span class="muted small">Car {{ n }} on course</span>
            <strong class="car">#{{ boxes[n - 1].item?.driver.carNumber ?? '?' }}</strong>
            <span class="clock" aria-hidden="true">{{ clockText(runningMs(boxes[n - 1].start, now, offset)) }}</span>
            <span v-if="boxes[n - 1].item" class="small">{{ boxes[n - 1].item?.driver.firstName }} {{ boxes[n - 1].item?.driver.lastName }} · {{ boxes[n - 1].item?.driver.className }}</span>
            <span class="calls">
              {{ boxes[n - 1].item?.cones ?? 0 }} cone{{ boxes[n - 1].item?.cones === 1 ? '' : 's' }}<template v-if="boxes[n - 1].item?.penalty"> · {{ PENALTY_MARKS[boxes[n - 1].item?.penalty ?? ''] }}</template>
            </span>
          </template>
          <span v-else class="muted">Ready</span>
        </li>
      </ol>
      <p v-if="cars.length > BOXES" class="alert" role="status">{{ cars.length - BOXES }} more car{{ cars.length - BOXES === 1 ? '' : 's' }} on course than boxes.</p>

      <h2>Runs</h2>
      <div class="table-wrap">
        <table class="runs" data-testid="chrono-runs">
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col">Car</th>
              <th scope="col">Driver</th>
              <th scope="col">Time</th>
              <th scope="col">Splits</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="f in finishes" :key="f.run.id">
              <td>{{ f.run.runNumber }}</td>
              <td>#{{ f.driver?.carNumber ?? '?' }}</td>
              <td>{{ f.driver?.firstName }} {{ f.driver?.lastName }}</td>
              <td><TimeCell :run="f.run" /></td>
              <td class="mono">{{ splitsText(f.run.splits, formatMs) }}</td>
              <td class="mono">{{ total(f.run) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="finishes.length === 0" class="muted">No runs yet.</p>
    </template>
  </section>
</template>

<style scoped>
.boxes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.box {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-height: 10rem;
}
.idle {
  align-content: center;
  justify-items: center;
}
.car {
  font-size: var(--font-size-4);
}
.clock {
  font-family: var(--font-mono);
  font-size: var(--font-size-6);
  font-variant-numeric: tabular-nums;
  font-weight: bold;
  line-height: 1;
}
.calls {
  font-weight: bold;
}
.table-wrap {
  overflow-x: auto;
}
.runs {
  width: 100%;
  border-collapse: collapse;
}
.runs th,
.runs td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
}
.mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
</style>
