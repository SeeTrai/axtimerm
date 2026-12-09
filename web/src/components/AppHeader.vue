<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { useCurrentClub } from '../composables/useCurrentClub.js';
import ConnectionBadge from './ConnectionBadge.vue';
import ThemeMenu from './ThemeMenu.vue';
import UserMenu from './UserMenu.vue';

const club = useCurrentClub();
</script>

<template>
  <header class="app-header">
    <div class="app-header-start">
      <RouterLink to="/" class="app-header-brand" aria-label="AXti.me RM home">
        <img
          class="app-header-logo"
          :class="{ 'has-club': club }"
          src="/axtime-logo.png"
          alt=""
        />
        <img class="app-header-mark" :class="{ 'has-club': club }" src="/icon-192.png" alt="" />
        <span class="app-header-product" :class="{ 'has-club': club }">RM</span>
      </RouterLink>
      <RouterLink
        v-if="club"
        :to="`/c/${club.shortName}`"
        class="app-header-club"
        data-testid="header-club"
      >
        {{ club.name }}
      </RouterLink>
    </div>
    <div class="app-header-end">
      <slot />
      <ConnectionBadge />
      <ThemeMenu />
      <UserMenu />
    </div>
  </header>
</template>

<style scoped>
.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: 3.5rem;
  padding: var(--space-1) var(--space-4);
  padding-top: max(var(--space-1), env(safe-area-inset-top));
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-border);
}
.app-header-start {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}
.app-header-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-weight: 700;
  color: var(--color-text);
  text-decoration: none;
  flex-shrink: 0;
}
.app-header-logo {
  display: block;
  height: 1.25rem;
  width: auto;
}
.app-header-mark {
  display: none;
  height: 1.75rem;
  width: auto;
}
.app-header-club {
  overflow: hidden;
  font-weight: 600;
  color: var(--color-text);
  text-decoration: none;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.app-header-end {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}
/* Phones: the club name matters more than the product name. */
@media (max-width: 40rem) {
  .app-header {
    padding-inline: var(--space-3);
  }
  .app-header-product.has-club,
  .app-header-logo.has-club {
    display: none;
  }
  .app-header-mark.has-club {
    display: block;
  }
}
/* Printed pages (PIN cards, printables) show only their own content. */
@media print {
  .app-header {
    display: none;
  }
}
</style>
