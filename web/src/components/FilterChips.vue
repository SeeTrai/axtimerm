<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A row of filter buttons where one is on (UI redesign, step 6): "To do 28 · Done 84 · All 112".
     Big enough to tap on a tablet at the gate; each says how many it would show. -->
<script setup>
defineProps({
  /** @type {import('vue').PropType<{ value: string, label: string, count?: number }[]>} */
  options: { type: Array, required: true },
  label: { type: String, required: true },
});
const model = defineModel({ type: String, required: true });
</script>

<template>
  <fieldset class="chips">
    <legend class="visually-hidden">{{ label }}</legend>
    <button
      v-for="o in options"
      :key="o.value"
      class="chip"
      type="button"
      :aria-pressed="model === o.value"
      @click="model = o.value"
    >
      {{ o.label }}<span v-if="o.count !== undefined" class="n">{{ o.count }}</span>
    </button>
  </fieldset>
</template>

<style scoped>
.chips {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  padding: var(--space-1);
  margin: 0;
  border: 0;
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.chip {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap-target);
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-1);
  background: none;
  color: var(--color-text-muted);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.chip[aria-pressed='true'] {
  background: var(--color-surface);
  color: var(--color-text);
  /* A shadow, not an outline, so the global focus ring still shows on the selected chip. */
  box-shadow: 0 0 0 var(--border-width) var(--color-border);
}
.n {
  font-variant-numeric: tabular-nums;
  font-weight: 400;
}
</style>
