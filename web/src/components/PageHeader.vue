<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The standard top of a page: title, optional description, actions on the right. -->
<script setup>
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
});
</script>

<template>
  <div class="page-header">
    <div class="page-header-text">
      <h1>{{ title }}</h1>
      <p v-if="description || $slots.description" class="muted">
        <slot name="description">{{ description }}</slot>
      </p>
    </div>
    <div v-if="$slots.actions" class="page-header-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.page-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-end;
  justify-content: space-between;
}
.page-header-text {
  display: grid;
  gap: var(--space-1);
}
.page-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
