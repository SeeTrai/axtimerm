<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  One driver's event for the announcer (UI redesign step 19): their best and places as labelled tiles,
  then each run as its own tile (run number, time, class place after it), then the season line.
  Shared by the last finish card and the driver dialog, so both read the same way.
-->
<script setup>
import { computed } from 'vue';
import { bestRunId, bestText } from '../results.js';
import TimeCell from './TimeCell.vue';

const props = defineProps({
  /** @type {import('vue').PropType<import('../results.js').ResultItem>} */
  driver: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../announcer.js').AnnouncedRun[]>} */
  runs: { type: Array, required: true },
  season: { type: String, default: '' },
  /** The run to mark as the latest (the one the announcer is talking about). */
  latestRunId: { type: Number, default: null },
});

const best = computed(() => bestRunId(props.runs, props.driver.bestMs));
/** @param {number} n */
const place = (n) => (n > 0 ? `P${n}` : '—');
</script>

<template>
  <div class="driver-detail">
    <ul class="places" aria-label="Places now">
      <li><span class="label">Best</span><span class="value time">{{ bestText(driver.bestMs) }}</span></li>
      <li><span class="label">In class</span><span class="value">{{ place(driver.rankClass) }}</span></li>
      <li><span class="label">Overall</span><span class="value">{{ place(driver.rankOverall) }}</span></li>
      <li><span class="label">PAX</span><span class="value">{{ place(driver.rankPax) }}</span></li>
    </ul>
    <ol v-if="runs.length > 0" class="runs" aria-label="Runs">
      <li v-for="r in runs" :key="r.id" :class="{ latest: r.id === latestRunId, best: r.id === best }">
        <span class="label">Run {{ r.driverRunNumber || '–' }}<template v-if="r.id === latestRunId"> · latest</template></span>
        <TimeCell class="value" :run="r" :best="r.id === best" />
        <span class="label">{{ !r.penalty && r.rankClass ? `P${r.rankClass} in class after` : ' ' }}</span>
      </li>
    </ol>
    <p v-else class="muted">No runs yet.</p>
    <p v-if="season" class="season" data-testid="announcer-season">{{ season }}</p>
  </div>
</template>

<style scoped>
.driver-detail {
  display: grid;
  gap: var(--space-3);
}
.places,
.runs {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.places {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
@media (min-width: 30rem) {
  .places {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.runs {
  grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
}
.places li,
.runs li {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.runs li.latest {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.label {
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.value {
  font-size: var(--font-size-3);
  font-weight: 600;
}
.time {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.season {
  margin: 0;
}
</style>
