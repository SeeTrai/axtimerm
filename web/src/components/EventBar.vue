<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  The event bar on race-day screens (UI redesign, step 1): which event this is, and a tab for each
  race-day screen the login may open, so a volunteer moves between Time Keeper and Cone Counter
  in one click. It replaces the club sidebar there, which was about club admin, not the event.
-->
<script setup>
import { computed } from 'vue';
import { useEventPage } from '../composables/useEventPage.js';
import { eventNav } from '../navigation.js';
import { useAuthStore } from '../stores/auth.js';

const auth = useAuthStore();
const { club, event } = useEventPage();
const items = computed(() =>
  club.value && event.value ? eventNav(club.value, event.value.id, auth.can) : [],
);
</script>

<template>
  <nav v-if="club && event" class="event-bar" aria-label="Event screens" data-testid="event-bar">
    <RouterLink :to="`/c/${club.shortName}/events/${event.id}`" class="event-bar-event">
      {{ event.name }}
    </RouterLink>
    <ul v-if="items.length > 1">
      <li v-for="item in items" :key="item.to">
        <RouterLink :to="item.to" class="event-bar-tab">
          <component :is="item.icon" :size="16" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.event-bar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-4);
  overflow-x: auto;
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-border);
  scrollbar-width: thin;
}
.event-bar-event {
  flex: none;
  font-weight: 700;
  color: var(--color-text);
  text-decoration: none;
  white-space: nowrap;
}
.event-bar-event:hover {
  text-decoration: underline;
}
.event-bar ul {
  display: flex;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}
.event-bar-tab {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap-target);
  padding: 0 var(--space-3);
  border-radius: var(--radius-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  text-decoration: none;
  white-space: nowrap;
}
.event-bar-tab:hover {
  background: var(--color-surface-2);
  color: var(--color-text);
}
/* exact-active: the Results tab must not light up on a run page below it. */
.event-bar-tab.router-link-exact-active {
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}
@media (max-width: 40rem) {
  .event-bar {
    padding-inline: var(--space-3);
  }
}
@media print {
  .event-bar {
    display: none;
  }
}
</style>
