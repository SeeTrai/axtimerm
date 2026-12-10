<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Shown at / when the install has two or more clubs (one club redirects straight to it). -->
<script setup>
import { ChevronRight } from '@lucide/vue';
import { onMounted, ref } from 'vue';
import EmptyState from '../components/EmptyState.vue';
import PageHeader from '../components/PageHeader.vue';
import { useAuthStore } from '../stores/auth.js';
import { useClubsStore } from '../stores/clubs.js';

const auth = useAuthStore();
const clubs = useClubsStore();
const error = ref('');

onMounted(async () => {
  try {
    await clubs.load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
});
</script>

<template>
  <section class="stack">
    <PageHeader title="AXti.me RM" description="Choose your club." />
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <ul class="clubs" data-testid="clubs">
      <li v-for="club in clubs.items" :key="club.id">
        <RouterLink class="card club" :to="`/c/${club.shortName}`" :data-address="`/c/${club.shortName}`"
          >{{ club.name }}<ChevronRight class="club-go" :size="20" aria-hidden="true"
        /></RouterLink>
      </li>
    </ul>
    <EmptyState v-if="!error && clubs.items.length === 0" title="No clubs yet" />
    <section
      v-if="auth.can('clubs.create') || auth.can('backups.manage') || auth.can('server.manage')"
      class="card stack owner"
      aria-labelledby="owner-title"
    >
      <h2 id="owner-title">This server</h2>
      <p class="owner-links">
        <RouterLink v-if="auth.can('clubs.create')" class="btn" to="/clubs/new">Add a club</RouterLink>
        <RouterLink v-if="auth.can('backups.manage')" class="btn" to="/backups">Backups</RouterLink>
        <RouterLink v-if="auth.can('server.manage')" class="btn" to="/server">Server settings</RouterLink>
        <RouterLink v-if="auth.can('clubs.create')" class="btn" to="/import-rm">Import from RM 2</RouterLink>
        <RouterLink v-if="auth.can('clubs.create')" class="btn" to="/demo">Demo club</RouterLink>
      </p>
    </section>
    <p><RouterLink to="/about">About this server</RouterLink></p>
  </section>
</template>

<style scoped>
.owner-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
/* Each club is a big card to tap, with its web address under the name (UI redesign, step 12).
   The address is drawn from data-address so the link's name stays the club's name. */
.clubs {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
  padding: 0;
  list-style: none;
}
.club {
  position: relative;
  display: block;
  min-height: 100%;
  padding: var(--space-4) var(--space-7) var(--space-4) var(--space-4);
  font-size: var(--font-size-3);
  font-weight: 600;
  color: var(--color-text);
  text-decoration: none;
}
.club::after {
  display: block;
  content: attr(data-address);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 400;
}
.club-go {
  position: absolute;
  top: 50%;
  right: var(--space-4);
  translate: 0 -50%;
  color: var(--color-text-muted);
}
.club:hover {
  border-color: var(--color-accent);
}
.club:hover .club-go {
  color: var(--color-accent);
}
.owner {
  max-width: 48rem;
}
</style>
