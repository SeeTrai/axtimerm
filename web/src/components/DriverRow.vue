<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  One driver in a result list (P6.1): place, car, name, class, best time and the gap to the
  driver ahead. Tapping the row opens every run with cones and penalties, best run marked. The
  star keeps "my car" highlighted on this device.
-->
<script setup>
import { ChevronDown, ChevronRight, Star } from '@lucide/vue';
import { computed } from 'vue';
import { bestRunId, bestText, gapText } from '../results.js';
import RunGroupBadge from './RunGroupBadge.vue';
import TimeCell from './TimeCell.vue';

const props = defineProps({
  /** @type {import('vue').PropType<import('../results.js').ResultItem>} */
  driver: { type: Object, required: true },
  /** Place in this list, 0 for none yet. */
  place: { type: Number, default: 0 },
  /** The time this list ranks on (total or PAX). */
  bestMs: { type: Number, default: 0 },
  /** Gap to the driver ahead in this list. */
  gapMs: { type: Number, default: 0 },
  /** @type {import('vue').PropType<import('../results.js').ResultRun[]>} */
  runs: { type: Array, default: () => [] },
  /** @type {import('vue').PropType<{ name: string, color: string, label?: string } | null>} */
  runGroup: { type: Object, default: null },
  starred: { type: Boolean, default: false },
  /** Show the star button (screens without "my car" leave it out). */
  canStar: { type: Boolean, default: true },
  open: { type: Boolean, default: false },
  /** Where a run opens (its detail page with splits and cones by station), or null for no link. */
  /** @type {import('vue').PropType<((run: import('../results.js').ResultRun) => string) | null>} */
  runHref: { type: Function, default: null },
  /** Show every run's time in the row when the list is wide enough (UI redesign step 8). */
  inlineRuns: { type: Boolean, default: false },
  /** The driver's season place (P7.3), shown with the runs; '' for none. */
  seasonText: { type: String, default: '' },
});
const emit = defineEmits(['toggle', 'star']);

const best = computed(() => bestRunId(props.runs, props.driver.bestMs));
const who = computed(() => `#${props.driver.carNumber} ${props.driver.firstName} ${props.driver.lastName}`);
</script>

<template>
  <li class="driver-row" :class="{ starred, open, 'with-runs': inlineRuns }" :data-car="driver.carNumber">
    <div class="line">
      <span class="place" :aria-label="place ? `Place ${place}` : 'No place yet'">{{ place || '–' }}</span>
      <span v-if="!canStar" aria-hidden="true" />
      <button
        v-else
        class="icon-btn star"
        type="button"
        :aria-pressed="starred"
        :aria-label="starred ? `Unstar ${who}` : `Star ${who}`"
        @click="emit('star', driver.carNumber)"
      >
        <Star :size="18" aria-hidden="true" :fill="starred ? 'currentColor' : 'none'" />
      </button>
      <button class="who" type="button" :aria-expanded="open" @click="emit('toggle', driver.id)">
        <span class="name">
          <strong>#{{ driver.carNumber }}</strong> {{ driver.firstName }} {{ driver.lastName }}
        </span>
        <span class="muted small meta">
          {{ driver.className }}<template v-if="driver.isFun"> · FUN</template>
          <template v-if="runGroup"> · <RunGroupBadge :group="runGroup" /></template>
        </span>
        <component :is="open ? ChevronDown : ChevronRight" class="chevron" :size="16" aria-hidden="true" />
      </button>
      <!-- A glance at every run for sighted readers on a wide list; the opened list below is the
           accessible one, with links. -->
      <span v-if="inlineRuns" class="runs-inline" aria-hidden="true">
        <TimeCell v-for="r in runs" :key="r.id" :run="r" :best="r.id === best" />
      </span>
      <span class="best">
        <span class="time">{{ bestText(bestMs) }}</span>
        <span class="muted small gap">{{ gapText(gapMs) }}</span>
      </span>
    </div>
    <ol v-if="open" class="runs" :aria-label="`Runs of ${who}`">
      <li v-for="r in runs" :key="r.id">
        <span class="muted small">Run {{ r.driverRunNumber || '–' }}</span>
        <RouterLink v-if="runHref" :to="runHref(r)" class="run-link"><TimeCell :run="r" :best="r.id === best" /></RouterLink>
        <TimeCell v-else :run="r" :best="r.id === best" />
      </li>
      <li v-if="runs.length === 0" class="muted small">No runs yet.</li>
      <li v-if="seasonText" class="small season" data-testid="season-rank">{{ seasonText }}</li>
    </ol>
  </li>
</template>

<style scoped>
.driver-row {
  border-bottom: var(--border-width) solid var(--color-border);
}
.driver-row.starred {
  background: var(--color-surface);
  box-shadow: inset var(--space-1) 0 0 var(--color-accent);
}
.line {
  display: grid;
  /* minmax(0, …) lets a long name wrap instead of pushing the best time off a phone screen. */
  grid-template-columns: var(--space-6) var(--tap-target) minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap-target);
}
.runs-inline {
  display: none;
}
/* A wide list (laptop, TV): name, then every run, then the best time. */
@container (min-width: 44rem) {
  .with-runs .line {
    grid-template-columns: var(--space-6) var(--tap-target) minmax(10rem, 16rem) minmax(0, 1fr) auto;
  }
  .runs-inline {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    font-size: var(--font-size-1);
    color: var(--color-text-muted);
  }
  .runs-inline .best {
    color: var(--color-text);
  }
}
.place {
  font-weight: bold;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.who {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  min-width: 0;
  align-items: center;
  column-gap: var(--space-2);
  min-height: var(--tap-target);
  padding: var(--space-1) 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.name,
.meta {
  overflow-wrap: anywhere;
}
.meta {
  grid-column: 1;
}
.chevron {
  grid-row: 1 / span 2;
  grid-column: 2;
}
.best {
  display: grid;
  justify-items: end;
}
.time {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: bold;
}
.runs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin: 0;
  padding: 0 0 var(--space-3) calc(var(--space-6) + var(--tap-target) + var(--space-4));
  list-style: none;
}
.runs li {
  display: grid;
}
.run-link {
  color: inherit;
}
.runs .season {
  flex-basis: 100%;
}
</style>
