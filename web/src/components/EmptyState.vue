<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- What a page shows when there's nothing to list yet, or nothing at this address. -->
<script setup>
import { Inbox } from '@lucide/vue';

defineProps({
  title: { type: String, required: true },
  text: { type: String, default: '' },
  /** A Lucide icon component. */
  icon: { type: [Object, Function], default: () => Inbox },
});
</script>

<template>
  <div class="empty-state" data-testid="empty-state">
    <component :is="icon" :size="36" aria-hidden="true" class="empty-state-icon" />
    <h2>{{ title }}</h2>
    <p v-if="text" class="muted">{{ text }}</p>
    <div v-if="$slots.default" class="empty-state-actions"><slot /></div>
  </div>
</template>

<style scoped>
.empty-state {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-4);
  text-align: center;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-2);
}
.empty-state-icon {
  color: var(--color-text-muted);
}
.empty-state h2 {
  font-size: var(--font-size-3);
}
.empty-state-actions {
  margin-top: var(--space-2);
}
</style>
