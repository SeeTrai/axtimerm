<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!--
  The club sections. `variant="side"` is a sidebar on wide screens and a scrolling tab strip on
  narrow ones (admin layout); `variant="bottom"` is a tab bar fixed to the bottom on phones
  (operator layout) and a sidebar on wide screens.
-->
<script setup>
import { computed } from 'vue';
import { useCurrentClub } from '../composables/useCurrentClub.js';
import { clubNav } from '../navigation.js';
import { useAuthStore } from '../stores/auth.js';

defineProps({ variant: { type: String, default: 'side' } });
const auth = useAuthStore();
const club = useCurrentClub();
const items = computed(() => (club.value ? clubNav(club.value, auth.can) : []));
</script>

<template>
  <nav v-if="items.length > 1" class="club-nav" :class="`club-nav-${variant}`" aria-label="Club">
    <ul>
      <li v-for="item in items" :key="item.to">
        <RouterLink :to="item.to" class="club-nav-link">
          <component :is="item.icon" :size="18" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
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
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-1);
  color: var(--color-text);
  text-decoration: none;
  white-space: nowrap;
}
.club-nav-link:hover {
  background: var(--color-bg);
}
.club-nav-link.router-link-active {
  color: var(--color-accent);
  font-weight: 700;
}

/* Narrow: side nav becomes a scrolling strip under the header. */
.club-nav-side {
  overflow-x: auto;
  padding: var(--space-1) var(--space-3);
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-border);
}

/* Narrow: bottom tab bar for one-handed use. */
.club-nav-bottom {
  position: fixed;
  z-index: 40;
  inset-inline: 0;
  bottom: 0;
  padding-bottom: env(safe-area-inset-bottom);
  background: var(--color-surface);
  border-top: var(--border-width) solid var(--color-border);
}
.club-nav-bottom ul {
  justify-content: space-around;
}
.club-nav-bottom .club-nav-link {
  flex-direction: column;
  gap: 0;
  font-size: var(--font-size-1);
  min-height: var(--bottom-nav-height);
  justify-content: center;
}

/* Wide: both variants become a sidebar. */
@media (min-width: 64rem) {
  .club-nav-side,
  .club-nav-bottom {
    position: sticky;
    top: 0;
    align-self: start;
    width: 14rem;
    padding: var(--space-3);
    background: none;
    border: 0;
  }
  .club-nav ul {
    flex-direction: column;
  }
  .club-nav-bottom .club-nav-link {
    flex-direction: row;
    gap: var(--space-2);
    font-size: var(--font-size-2);
    min-height: var(--tap-target);
    justify-content: flex-start;
  }
}
/* Printed pages (PIN cards, printables) show only their own content. */
@media print {
  .club-nav {
    display: none;
  }
}
</style>
