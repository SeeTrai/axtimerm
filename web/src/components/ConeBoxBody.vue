<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The inside of one Cone Counter tile (P4B.6, redesigned in UI step 3): the car and its cones in
     big type, the driver, and where the car is (finished with its time, on course with a running
     clock, next, queued), plus the result and the per-station calls. The view puts it in a button
     (by station) or a div with +1 / −1 under it (basic). -->
<script setup>
import { hitsText } from '../coneCounter.js';
import { formatMs, PENALTY_LABELS } from '../timeKeeper.js';
import RunningClock from './RunningClock.vue';

defineProps({
  /** @type {import('vue').PropType<import('../coneCounter.js').ConeRun>} */
  run: { type: Object, required: true },
  /** @type {import('vue').PropType<{ carNumber: string, firstName: string, lastName: string, className: string } | undefined>} */
  driver: { type: Object, default: undefined },
  color: { type: String, default: undefined },
  /** Show the per-station calls (by-station mode). */
  stations: { type: Boolean, default: false },
  /** @type {import('vue').PropType<import('../coneCounter.js').BoxState>} */
  state: { type: String, default: 'queued' },
  /** The car's start, while it is on course. */
  start: { type: Object, default: undefined },
  offset: { type: Number, default: 0 },
});
</script>

<template>
  <span class="stripe" :style="{ background: color ?? 'transparent' }" aria-hidden="true" />
  <span class="tile">
  <strong class="num">{{ driver?.carNumber ?? '?' }}</strong>
  <span class="who">{{ driver?.firstName }} {{ driver?.lastName }}</span>
  <span class="meta">
    {{ driver?.className }} ·
    <template v-if="state === 'done'">{{ run.rawMs > 0 ? formatMs(run.rawMs) : 'finished' }}</template>
    <template v-else-if="state === 'course'">on course <RunningClock v-if="start" :start="start" :offset="offset" /></template>
    <template v-else-if="state === 'next'">next</template>
    <template v-else>queued</template>
  </span>
  <span v-if="run.penalty || (stations && hitsText(run.coneHits))" class="calls">
    <span v-if="run.penalty" class="penalty">{{ PENALTY_LABELS[/** @type {'dnf' | 'off' | 'rerun'} */ (run.penalty)] }}</span>
    <span v-if="stations && hitsText(run.coneHits)">{{ hitsText(run.coneHits) }}</span>
  </span>
  <!-- After the name in reading order, so a tile's name starts "22 Blake …"; shown top right. -->
  <strong class="total" :class="{ some: run.cones > 0 }" :aria-label="`${run.cones} cones`">{{ run.cones }}</strong>
  </span>
</template>

<style scoped>
.stripe {
  position: absolute;
  inset: 0 auto 0 0;
  width: var(--space-1);
  border-radius: var(--radius-2) 0 0 var(--radius-2);
}
.tile {
  display: grid;
  grid-template-areas: 'num total' 'who who' 'meta meta' 'calls calls';
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  width: 100%;
}
.num {
  grid-area: num;
}
.total {
  grid-area: total;
}
.calls {
  grid-area: calls;
}
.num,
.total {
  font-size: var(--font-size-5);
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}
.total {
  color: var(--color-text-muted);
}
.total.some {
  color: var(--color-text);
}
.who {
  grid-area: who;
  overflow: hidden;
  width: 100%;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta {
  grid-area: meta;
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.calls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.penalty {
  padding: 0 var(--space-2);
  border: var(--border-width) solid var(--color-danger);
  border-radius: var(--radius-pill);
  color: var(--color-danger);
  font-weight: 700;
}
</style>
