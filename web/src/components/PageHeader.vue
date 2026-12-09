<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The standard top of a page: title, optional description, actions on the right. With `back`,
     the way back sits on the same line in front of the title ("← Points Event #8 / Announcer"), so
     a page no longer spends three lines on a back link, its title and the event's name again
     (Chris, 2026-12-09). -->
<script setup>
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
  /** Where the back link goes (a route location); none when empty. */
  back: { type: [String, Object], default: '' },
  /** The back link's text, usually the page it goes to: the event's name. */
  backLabel: { type: String, default: '' },
});
</script>

<template>
  <div class="page-header" :class="{ 'with-back': back }">
    <div class="page-header-text">
      <div v-if="back" class="page-header-line">
        <RouterLink class="page-back no-print" :to="back">← {{ backLabel }}</RouterLink>
        <span class="page-sep no-print" aria-hidden="true">/</span>
        <h1>{{ title }}</h1>
      </div>
      <h1 v-else>{{ title }}</h1>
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
.page-header.with-back {
  align-items: center;
}
.page-header-text {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}
.page-header-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: baseline;
}
/* The title gives way to the link in size, so the line stays one line on a laptop and wraps
   cleanly on a phone. */
.with-back h1 {
  font-size: var(--font-size-4);
}
.page-back {
  font-size: var(--font-size-2);
}
.page-sep {
  color: var(--color-text-muted);
}
.page-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
@media print {
  .no-print {
    display: none;
  }
}
</style>
