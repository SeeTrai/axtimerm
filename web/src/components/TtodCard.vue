<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- One TTOD or fun stat (P6.1): what it is, the car and driver, and the time or count. -->
<script setup>
defineProps({
  /** @type {import('vue').PropType<import('../results.js').StatCard>} */
  card: { type: Object, required: true },
});
</script>

<template>
  <div class="ttod-card card" :data-stat="card.key">
    <p class="label">{{ card.label }}</p>
    <p class="value">{{ card.text }}</p>
    <p v-if="card.driver" class="who">
      <strong>#{{ card.driver.carNumber }}</strong> {{ card.driver.firstName }} {{ card.driver.lastName }}
      <span class="muted">{{ card.driver.className }}</span>
    </p>
  </div>
</template>

<style scoped>
.ttod-card {
  display: grid;
  gap: var(--space-1);
}
.ttod-card p {
  margin: 0;
}
.label {
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.value {
  font-family: var(--font-mono);
  font-size: var(--font-size-4);
  font-variant-numeric: tabular-nums;
}
</style>
