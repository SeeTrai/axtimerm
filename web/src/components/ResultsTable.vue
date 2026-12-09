<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  A ranked list of drivers (P6.1), for overall, PAX or one class group. `rank` says which place,
  time and gap each row shows. Rows open to show the driver's runs; only open rows render them,
  so 300 drivers stay light without a virtual list.
-->
<script setup>
import { computed } from 'vue';
import { seasonRankText } from '../standings.js';
import DriverRow from './DriverRow.vue';

const props = defineProps({
  /** @type {import('vue').PropType<import('../results.js').ResultItem[]>} */
  drivers: { type: Array, required: true },
  /** @type {import('vue').PropType<'overall' | 'pax' | 'class' | 'classPax'>} */
  rank: { type: String, default: 'overall' },
  /** @type {import('vue').PropType<Map<number, import('../results.js').ResultRun[]>>} */
  runs: { type: Map, default: () => new Map() },
  /** @type {import('vue').PropType<Map<number, { name: string, color: string, label?: string }>>} */
  runGroups: { type: Map, default: () => new Map() },
  /** @type {import('vue').PropType<Set<string>>} */
  starred: { type: Set, default: () => new Set() },
  /** @type {import('vue').PropType<Set<number>>} */
  open: { type: Set, default: () => new Set() },
  label: { type: String, default: 'Results' },
  canStar: { type: Boolean, default: true },
  /** Show every run's time in the row when the list is wide enough (a laptop or a TV). */
  inlineRuns: { type: Boolean, default: false },
  /** @type {import('vue').PropType<((run: import('../results.js').ResultRun) => string) | null>} */
  runHref: { type: Function, default: null },
  /** Season places by entry id (P7.3), shown in open rows. */
  /** @type {import('vue').PropType<Map<number, import('../api/events.js').SeasonRank>>} */
  seasonRanks: { type: Map, default: () => new Map() },
});
const emit = defineEmits(['toggle', 'star']);

/** @param {import('../results.js').ResultItem} p */
function columns(p) {
  switch (props.rank) {
    case 'pax':
      return { place: p.rankPax, bestMs: p.bestPaxMs, gapMs: p.diffPrevPaxMs };
    case 'class':
      return { place: p.rankClass, bestMs: p.bestMs, gapMs: p.diffPrevClassMs };
    case 'classPax':
      return { place: p.rankClass, bestMs: p.bestPaxMs, gapMs: p.diffPrevClassMs };
    default:
      return { place: p.rankOverall, bestMs: p.bestMs, gapMs: p.diffPrevOverallMs };
  }
}
const rows = computed(() => props.drivers.map((p) => ({ p, ...columns(p) })));
</script>

<template>
  <ol class="results-table" :aria-label="label">
    <DriverRow
      v-for="row in rows"
      :key="row.p.id"
      :driver="row.p"
      :place="row.place"
      :best-ms="row.bestMs"
      :gap-ms="row.gapMs"
      :runs="runs.get(row.p.id) ?? []"
      :run-group="row.p.runGroupId === null ? null : (runGroups.get(row.p.runGroupId) ?? null)"
      :starred="starred.has(row.p.carNumber)"
      :open="open.has(row.p.id)"
      :can-star="canStar"
      :inline-runs="inlineRuns"
      :run-href="runHref"
      :season-text="open.has(row.p.id) ? seasonRankText(seasonRanks.get(row.p.id)) : ''"
      @toggle="emit('toggle', $event)"
      @star="emit('star', $event)"
    />
  </ol>
</template>

<style scoped>
.results-table {
  /* Rows can lay out by the list's own width (DriverRow shows the runs inline when it is wide). */
  container-type: inline-size;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
