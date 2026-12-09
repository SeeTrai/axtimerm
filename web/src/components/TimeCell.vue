<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  One run's time in a result table (P6.1): "45.123+2" with cones, or DNF / OFF / RRN (with the
  time beside it when there is one). The driver's best run is marked in words as well as weight,
  so color is never the only signal.
-->
<script setup>
import { computed } from 'vue';
import { runTimeText } from '../results.js';

const props = defineProps({
  /** @type {import('vue').PropType<{ rawMs: number, cones: number, penalty: import('../timeKeeper.js').Penalty }>} */
  run: { type: Object, required: true },
  best: { type: Boolean, default: false },
});
const text = computed(() => runTimeText(props.run));
</script>

<template>
  <span class="time-cell" :class="{ best, penalty: !!run.penalty }">
    {{ text }}<span v-if="best" class="visually-hidden"> (best)</span>
  </span>
</template>

<style scoped>
.time-cell {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.best {
  font-weight: bold;
  text-decoration: underline;
  text-underline-offset: var(--space-1);
}
.penalty {
  color: var(--color-text-muted);
}
</style>
