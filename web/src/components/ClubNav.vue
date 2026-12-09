<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  The club sections, as a strip of tabs under the header on every screen size (UI redesign,
  step 1: the old sidebar took a sixth of a laptop screen from every admin table).
-->
<script setup>
import { computed } from 'vue';
import { useCurrentClub } from '../composables/useCurrentClub.js';
import { clubNav } from '../navigation.js';
import { useAuthStore } from '../stores/auth.js';

const auth = useAuthStore();
const club = useCurrentClub();
const items = computed(() => (club.value ? clubNav(club.value, auth.can) : []));
</script>

<template>
  <nav v-if="items.length > 1" class="club-nav" aria-label="Club">
    <ul>
      <li v-for="item in items" :key="item.to">
        <RouterLink :to="item.to" class="club-nav-link">
          <component :is="item.icon" :size="16" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.club-nav {
  overflow-x: auto;
  padding: var(--space-1) var(--space-4);
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-border);
  scrollbar-width: thin;
}
.club-nav ul {
  display: flex;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.club-nav-link {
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
.club-nav-link:hover {
  background: var(--color-surface-2);
  color: var(--color-text);
}
.club-nav-link.router-link-active {
  background: var(--color-surface-2);
  color: var(--color-text);
  font-weight: 700;
}
@media (max-width: 40rem) {
  .club-nav {
    padding-inline: var(--space-3);
  }
}
/* Printed pages (PIN cards, printables) show only their own content. */
@media print {
  .club-nav {
    display: none;
  }
}
</style>
