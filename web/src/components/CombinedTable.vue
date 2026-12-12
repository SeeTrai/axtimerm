<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  A combined board of a multi-day event (phase-14 P14.5): place, driver, each day's best, the
  combined time and the gap. `kind` says which place, times and gap the rows show. Drivers without
  a place (missing a day, or a changed class on the class board) are listed after the others.
-->
<script setup>
import { CHANGED_CLASS, combinedGap } from '../multiDay.js';
import { formatMs } from '../timeKeeper.js';

const props = defineProps({
  /** @type {import('vue').PropType<import('../api/events.js').CombinedLine[]>} */
  lines: { type: Array, required: true },
  /** @type {import('vue').PropType<{ name: string }[]>} */
  days: { type: Array, required: true },
  /** @type {import('vue').PropType<'overall' | 'pax' | 'class' | 'classPax'>} */
  kind: { type: String, default: 'overall' },
  label: { type: String, default: 'Combined results' },
});

const usesPax = () => props.kind === 'pax' || props.kind === 'classPax';

/** @param {import('../api/events.js').CombinedLine} l */
const placeOf = (l) =>
  props.kind === 'overall'
    ? l.rankCombinedOverall
    : props.kind === 'pax'
      ? l.rankCombinedPax
      : l.rankCombinedClass;
/** @param {import('../api/events.js').CombinedLine} l */
const gapOf = (l) =>
  combinedGap(
    placeOf(l),
    props.kind === 'overall'
      ? l.diffCombinedOverallMs
      : props.kind === 'pax'
        ? l.diffCombinedPaxMs
        : l.diffCombinedClassMs,
  );
/** @param {import('../api/events.js').CombinedLine} l @param {number} i */
const dayTime = (l, i) => {
  const ms = (usesPax() ? l.dayBestsPaxMs : l.dayBestsMs)[i] ?? 0;
  return ms > 0 ? formatMs(ms) : '—';
};
/** @param {import('../api/events.js').CombinedLine} l */
const total = (l) => {
  const ms = usesPax() ? l.combinedPaxMs : l.combinedMs;
  return l.combinedDays === props.days.length && ms > 0 ? formatMs(ms) : '—';
};
</script>

<template>
  <div class="combined-wrap">
    <table class="combined" :aria-label="label" data-testid="combined-table">
      <thead>
        <tr>
          <th scope="col" class="num">#</th>
          <th scope="col">Driver</th>
          <th v-for="(d, i) in days" :key="i" scope="col" class="time">{{ d.name || `Day ${i + 1}` }}</th>
          <th scope="col" class="time">{{ usesPax() ? 'Combined PAX' : 'Combined' }}</th>
          <th scope="col" class="time">Gap</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="l in lines" :key="l.id" :class="{ unplaced: placeOf(l) === 0 }" data-testid="combined-row">
          <td class="num">{{ placeOf(l) || '—' }}</td>
          <td>
            <span class="car">#{{ l.carNumber }}</span> {{ l.firstName }} {{ l.lastName }}
            <span class="muted small">{{ l.className }}</span>
            <span v-if="l.combinedFlags & CHANGED_CLASS" class="tag warn">Changed class</span>
          </td>
          <td v-for="(d, i) in days" :key="i" class="time">{{ dayTime(l, i) }}</td>
          <td class="time strong">{{ total(l) }}</td>
          <td class="time muted">{{ gapOf(l) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.combined-wrap {
  overflow-x: auto;
}
.combined {
  width: 100%;
  border-collapse: collapse;
}
.combined th,
.combined td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: baseline;
}
.combined th {
  font-size: var(--font-size-1);
  color: var(--color-text-muted);
  font-weight: normal;
}
.num {
  width: 2.5rem;
  text-align: right;
}
.time {
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.strong {
  font-weight: bold;
}
.car {
  font-weight: bold;
}
.unplaced td {
  color: var(--color-text-muted);
}
.tag.warn {
  margin-left: var(--space-1);
  padding: 0 var(--space-1);
  border-radius: var(--radius-1);
  background: var(--color-warn-soft);
  color: var(--color-warn);
  font-size: var(--font-size-1);
}
</style>
