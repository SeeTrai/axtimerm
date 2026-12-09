<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A run group's color dot with its name, so the color is never the only signal (P6.1). -->
<script setup>
defineProps({
  /** @type {import('vue').PropType<{ name: string, color: string, label?: string } | null>} */
  group: { type: Object, default: null },
});
</script>

<template>
  <span v-if="group" class="run-group-badge">
    <span class="dot" :style="{ background: group.color }" aria-hidden="true" />{{ group.name
    }}<template v-if="group.label"> ({{ group.label }})</template>
  </span>
</template>

<style scoped>
.run-group-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  white-space: nowrap;
}
.dot {
  display: inline-block;
  width: var(--space-3);
  height: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
}
</style>
