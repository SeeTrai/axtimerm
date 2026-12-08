<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!--
  Timer display (phase 6, P6.4; replaces rm's event_timerdisplay). Public, for a TV at the finish
  or in the paddock, readable from 15 m at 1080p: the last finish huge (car, driver, time, cones,
  class place) with the cars on course and up next below. Light or dark comes from the theme menu,
  which every screen has (UI-01). "Full screen" hides the browser around it.
-->
<script setup>
import { Maximize } from '@lucide/vue';
import { computed, ref } from 'vue';
import EmptyState from '../../components/EmptyState.vue';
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
  totalText,
  withDrivers,
} from '../../displays.js';
import { useConnectionStatus } from '../../realtime/socket.js';
import { runTimeText } from '../../results.js';
import { formatMs } from '../../timeKeeper.js';

const { club, event, eventId, loading, error, showError } = useEventPage();
const { queue, starts, offset } = useCourse(eventId, { onError: showError });
const { runs } = useAllRuns(eventId, { onError: showError });
const { items: results } = useEventResults(eventId, { onError: showError });
const { status } = useConnectionStatus();
const now = useNow(100);

const drivers = computed(() => new Map(results.value.map((p) => [p.id, p])));
const last = computed(() => withDrivers(recentFinishes(runs.value, 1), drivers.value)[0] ?? null);
const cars = computed(() => courseCars(queue.value, starts.value));
const next = computed(() => atStartLine(queue.value, starts.value.length, 3));
const conePenaltyMs = computed(() => event.value?.conePenaltyMs ?? 2000);

/** @type {import('vue').Ref<HTMLElement | null>} */
const screen = ref(null);
function fullScreen() {
  screen.value?.requestFullscreen?.().catch(() => {});
}
</script>

<template>
  <section ref="screen" class="timer-display">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <div class="top">
        <RouterLink v-if="club" :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink>
        <button class="btn" type="button" @click="fullScreen"><Maximize :size="18" aria-hidden="true" /> Full screen</button>
      </div>
      <p v-if="status !== 'connected'" class="alert" role="status">Reconnecting…</p>

      <div class="last" data-testid="timer-last" aria-live="polite">
        <template v-if="last">
          <p class="driver">
            <strong>#{{ last.driver?.carNumber ?? '?' }}</strong> {{ last.driver?.firstName }} {{ last.driver?.lastName }}
            <span class="muted">{{ last.driver?.className }}</span>
          </p>
          <p class="time">{{ runTimeText(last.run) }}</p>
          <p class="facts">
            <span v-if="totalText(last.run, conePenaltyMs, formatMs)">Total {{ totalText(last.run, conePenaltyMs, formatMs) }}</span>
            <span v-if="placeText(last.run, last.driver?.className)">{{ placeText(last.run, last.driver?.className) }}</span>
          </p>
        </template>
        <p v-else class="time muted">—</p>
      </div>

      <div class="bottom">
        <section aria-labelledby="td-course">
          <h2 id="td-course">On course</h2>
          <ol class="rows" data-testid="timer-on-course">
            <li v-for="(car, i) in cars.slice(0, 3)" :key="car.start.id ?? `s${i}`">
              <strong>#{{ car.item?.driver.carNumber ?? '?' }}</strong>
              <span class="clock" aria-hidden="true">{{ clockText(runningMs(car.start, now, offset)) }}</span>
            </li>
          </ol>
          <p v-if="cars.length === 0" class="muted">Nobody</p>
        </section>
        <section aria-labelledby="td-next">
          <h2 id="td-next">Up next</h2>
          <ol class="rows" data-testid="timer-next">
            <li v-for="q in next" :key="q.id">
              <strong>#{{ q.driver.carNumber }}</strong> {{ q.driver.firstName }} {{ q.driver.lastName }}
            </li>
          </ol>
          <p v-if="next.length === 0" class="muted">Nobody queued</p>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
.timer-display {
  display: grid;
  gap: var(--space-4);
  min-height: 80vh;
  padding: var(--space-3);
  background: var(--color-bg);
  color: var(--color-text);
}
.top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-2);
}
.last {
  text-align: center;
}
.last p {
  margin: 0;
}
.driver {
  font-size: var(--font-size-display-name);
}
.time {
  font-family: var(--font-mono);
  font-size: var(--font-size-display-time);
  font-variant-numeric: tabular-nums;
  font-weight: bold;
  line-height: 1.05;
}
.facts {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-6);
  font-size: var(--font-size-display-line);
}
.bottom {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: var(--space-4);
  font-size: var(--font-size-display-list);
}
.bottom h2 {
  margin: 0;
  font-size: inherit;
  color: var(--color-text-muted);
}
.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
.rows li {
  display: flex;
  gap: var(--space-4);
}
.clock {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
</style>
