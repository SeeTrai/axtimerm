<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { Timer } from '@lucide/vue';
import ConnectionBadge from './ConnectionBadge.vue';
import UserMenu from './UserMenu.vue';
</script>

<template>
  <header class="app-header">
    <RouterLink to="/" class="app-header-brand">
      <Timer :size="22" aria-hidden="true" />
      <span>AXti.me RM</span>
    </RouterLink>
    <div class="app-header-end">
      <slot />
      <ConnectionBadge />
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
  padding: var(--space-2) var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
}
.app-header-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-weight: 700;
  color: var(--color-text);
  text-decoration: none;
}
.app-header-end {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
