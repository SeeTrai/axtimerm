<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Marks a queued car whose driver is in another run group than the one on course, with that
     group's name, so a forgotten run group change (or a driver in the wrong line) is noticed. -->
<script setup>
import { TriangleAlert } from '@lucide/vue';

defineProps({
  /** The driver's run group. */
  /** @type {import('vue').PropType<{ name: string, color: string }>} */
  group: { type: Object, required: true },
  /** The run group on course, for the tooltip. */
  /** @type {import('vue').PropType<{ name: string } | null>} */
  running: { type: Object, default: null },
});
</script>

<template>
  <span
    class="out-of-group"
    data-testid="out-of-group"
    :title="running ? `${group.name} group, but ${running.name} is running` : `${group.name} group`"
  >
    <TriangleAlert :size="14" aria-hidden="true" />
    <span class="dot" :style="{ background: group.color }" aria-hidden="true" />{{ group.name }}
    <span class="visually-hidden"> group, not the run group on course</span>
  </span>
</template>

<style scoped>
.out-of-group {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-warn-soft);
  color: var(--color-text);
  font-size: var(--font-size-0);
  font-weight: 600;
  white-space: nowrap;
}
.out-of-group :deep(svg) {
  color: var(--color-warn);
}
.dot {
  display: inline-block;
  width: var(--space-2);
  height: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
}
</style>
