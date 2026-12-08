<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- A car's running clock on the Time Keeper. Its own component so only this text redraws as the
     clock ticks, not the whole console with its runs table. -->
<script setup>
import { computed } from 'vue';
import { useNow } from '../../../composables/useNow.js';
import { clockText, runningMs } from '../../../displays.js';

const props = defineProps({
  start: { type: Object, required: true },
  offset: { type: Number, default: 0 },
});
const now = useNow(200);
const text = computed(() =>
  clockText(runningMs(/** @type {{ at: number }} */ (props.start), now.value, props.offset)),
);
</script>

<template>
  <span class="running-clock">{{ text }}</span>
</template>

<style scoped>
.running-clock {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  color: var(--color-accent);
}
</style>
