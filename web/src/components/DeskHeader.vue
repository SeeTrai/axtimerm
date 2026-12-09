<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The top of a desk screen (UI redesign, step 6: Driver check-in, Tech, Worker check-in): the
     title, how far along the day is ("84 of 112 teched") with a bar, and actions on the right. -->
<script setup>
import { computed } from 'vue';

const props = defineProps({
  title: { type: String, required: true },
  /** The title's heading level: 1 on its own page, lower where it is shown inside another (the UI kit). */
  level: { type: Number, default: 1 },
  done: { type: Number, required: true },
  total: { type: Number, required: true },
  /** What "done" means here, after the count: "teched", "checked in". */
  label: { type: String, required: true },
  /** Text after the count, such as the session shown. */
  extra: { type: String, default: '' },
});
const percent = computed(() =>
  props.total > 0 ? Math.round((Math.min(props.done, props.total) / props.total) * 100) : 0,
);
</script>

<template>
  <div class="desk-header">
    <component :is="`h${level}`" class="title">{{ title }}</component>
    <div class="progress" data-testid="desk-progress">
      <span class="count"><strong>{{ done }}</strong> of {{ total }} {{ label }}<template v-if="extra"> · {{ extra }}</template></span>
      <span class="bar" aria-hidden="true"><span class="fill" :style="{ width: `${percent}%` }" /></span>
    </div>
    <span class="spacer" />
    <div v-if="$slots.actions" class="actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.desk-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
}
.desk-header .title {
  font-size: var(--font-size-4);
}
.progress {
  display: grid;
  flex: 0 1 18rem;
  gap: var(--space-1);
  min-width: 12rem;
}
.count {
  color: var(--color-text-muted);
}
.count strong {
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}
.bar {
  display: block;
  height: var(--space-2);
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--color-surface-2);
}
.fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-ok);
}
.spacer {
  flex: 1;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
