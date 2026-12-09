<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  On course (phase 6, P6.4; replaces rm's event_oncourse). Public. Cars on course with a running
  clock counted from the server's start time, the newest finishes with splits and cones, and the
  cars at the start line.
-->
<script setup>
import { computed } from 'vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import RunGroupBadge from '../../components/RunGroupBadge.vue';
import TimeCell from '../../components/TimeCell.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import { useCourse } from '../../composables/useCourse.js';
import { useEventPage } from '../../composables/useEventPage.js';
import { useEventResults } from '../../composables/useEventResults.js';
import { useNow } from '../../composables/useNow.js';
import {
  atStartLine,
  clockText,
  courseCars,
  placeText,
  recentFinishes,
  runningMs,
  splitsText,
  withDrivers,
} from '../../displays.js';
import { useConnectionStatus } from '../../realtime/socket.js';
import { PENALTY_MARKS } from '../../results.js';
import { formatMs } from '../../timeKeeper.js';

const { club, event, eventId, loading, error, showError } = useEventPage();
const { queue, starts, offset } = useCourse(eventId, { onError: showError });
const { runs } = useAllRuns(eventId, { onError: showError });
const { items: results } = useEventResults(eventId, { onError: showError });
const { status } = useConnectionStatus();
const now = useNow(100);

const drivers = computed(() => new Map(results.value.map((p) => [p.id, p])));
const runGroups = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const cars = computed(() => courseCars(queue.value, starts.value));
const waiting = computed(() => atStartLine(queue.value, starts.value.length));
const finishes = computed(() => withDrivers(recentFinishes(runs.value, 10), drivers.value));
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="On course" :description="event.name" />
      <p v-if="status !== 'connected'" class="alert" role="status">Reconnecting… clocks and finishes catch up when the connection is back.</p>

      <div class="oc-grid">
        <section class="oc-main" aria-labelledby="oc-title">
          <h2 id="oc-title">On course now</h2>
          <ol class="cars" data-testid="on-course">
            <li v-for="(car, i) in cars" :key="car.start.id ?? `s${i}`" class="card car">
              <span class="clock" role="timer" aria-live="off">{{ clockText(runningMs(car.start, now, offset)) }}</span>
              <span v-if="car.item" class="who">
                <strong>#{{ car.item.driver.carNumber }}</strong> {{ car.item.driver.firstName }} {{ car.item.driver.lastName }}
                <span class="muted small">{{ car.item.driver.className }} · run {{ car.item.driverRunNumber || '–' }}</span>
              </span>
              <span v-else class="who muted">Car not queued</span>
              <span v-if="car.item && (car.item.cones > 0 || car.item.penalty)" class="calls">
                <template v-if="car.item.cones > 0">+{{ car.item.cones }} cone{{ car.item.cones === 1 ? '' : 's' }}</template>
                <template v-if="car.item.penalty"> {{ PENALTY_MARKS[car.item.penalty] }}</template>
              </span>
            </li>
          </ol>
          <p v-if="cars.length === 0" class="muted">Nobody on course.</p>
        </section>

        <div class="columns">
          <section class="card" aria-labelledby="start-title">
            <h2 id="start-title">At the start line</h2>
            <ol class="list" data-testid="at-start">
              <li v-for="q in waiting" :key="q.id">
                <strong>#{{ q.driver.carNumber }}</strong> {{ q.driver.firstName }} {{ q.driver.lastName }}
                <span class="muted small">{{ q.driver.className }}<template v-if="q.driver.runGroupId !== null"> · <RunGroupBadge :group="runGroups.get(q.driver.runGroupId) ?? null" /></template></span>
              </li>
            </ol>
            <p v-if="waiting.length === 0" class="muted">Nobody queued.</p>
          </section>
          <section class="card" aria-labelledby="recent-title">
            <h2 id="recent-title">Most recent finishes</h2>
            <ol class="list" data-testid="recent-finishes">
              <li v-for="f in finishes" :key="f.run.id">
                <strong>#{{ f.driver?.carNumber ?? '?' }}</strong> {{ f.driver?.firstName }} {{ f.driver?.lastName }}
                <TimeCell :run="f.run" />
                <span v-if="placeText(f.run, f.driver)" class="muted small"> · {{ placeText(f.run, f.driver) }}</span>
                <span v-if="splitsText(f.run.splits, formatMs)" class="muted small"> · splits {{ splitsText(f.run.splits, formatMs) }}</span>
              </li>
            </ol>
            <p v-if="finishes.length === 0" class="muted">No finishes yet.</p>
          </section>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.cars {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.car {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-4);
}
.clock {
  min-width: 6ch;
  font-family: var(--font-mono);
  font-size: var(--font-size-5);
  font-variant-numeric: tabular-nums;
  font-weight: bold;
}
.who {
  font-size: var(--font-size-3);
}
.calls {
  margin-left: auto;
  font-weight: bold;
}
/* The start line now comes before the finishes: it is what a grid marshal or a driver at the
   start looks for. On a laptop or TV the cars on course take the left and the lists sit beside
   them in bigger type (UI redesign, step 13). */
.oc-grid {
  display: grid;
  gap: var(--space-4);
  align-items: start;
}
.columns {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
}
.columns h2 {
  margin-bottom: var(--space-2);
  font-size: var(--font-size-3);
}
@media (min-width: 75rem) {
  .oc-grid {
    grid-template-columns: minmax(0, 3fr) minmax(20rem, 2fr);
  }
  .columns {
    grid-template-columns: 1fr;
  }
  .list {
    padding-left: var(--space-6);
    font-size: var(--font-size-3);
  }
}
.list {
  display: grid;
  gap: var(--space-1);
  padding-left: var(--space-4);
}
</style>
