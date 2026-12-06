<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The club's front page. Sections fill in as later phases land; until then they say when. -->
<script setup>
import { CalendarDays, ListOrdered, Settings, Trophy, UserCog, Users } from '@lucide/vue';
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import EmptyState from '../../components/EmptyState.vue';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';

const route = useRoute();
const auth = useAuthStore();
const clubs = useClubsStore();
const loaded = ref(false);

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
// On a one-club install `/` comes straight here, so this is where the owner finds "Add a club".
const canAddClub = computed(() => auth.can('clubs.create'));
const canManage = computed(() => (club.value ? auth.can('club.manage', { clubId: club.value.id }) : false));
const canManageMembers = computed(() =>
  club.value ? auth.can('members.manage', { clubId: club.value.id }) : false,
);

onMounted(async () => {
  await clubs.load().catch(() => {});
  loaded.value = true;
});

const SECTIONS = [
  { title: 'Events', icon: CalendarDays, text: 'Event schedule, registration and results.', phase: 3 },
  { title: 'Leaderboard', icon: Trophy, text: 'Season points standings.', phase: 7 },
];
</script>

<template>
  <section class="stack">
    <EmptyState v-if="loaded && !club" title="No club here" text="There is no club at this address.">
      <RouterLink class="btn" to="/">Choose a club</RouterLink>
    </EmptyState>
    <template v-else-if="club">
      <h1>{{ club.name }}</h1>

      <ul class="sections">
        <li v-for="section in SECTIONS" :key="section.title" class="card section" aria-disabled="true">
          <component :is="section.icon" :size="22" aria-hidden="true" />
          <h2>{{ section.title }}</h2>
          <p class="muted">{{ section.text }}</p>
          <p class="soon">Coming in Phase {{ section.phase }}</p>
        </li>
      </ul>

      <template v-if="canManage || canManageMembers">
        <h2>Club admin</h2>
        <ul class="sections">
          <li v-if="canManageMembers">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/members`">
              <Users :size="22" aria-hidden="true" />
              <h3>Members</h3>
              <p class="muted">Drivers, car numbers, contact details and cars.</p>
            </RouterLink>
          </li>
          <li v-if="canManage">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/seasons`">
              <ListOrdered :size="22" aria-hidden="true" />
              <h3>Seasons and classes</h3>
              <p class="muted">Classes, PAX indexes and points tables.</p>
            </RouterLink>
          </li>
          <li v-if="canManage">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/users`">
              <UserCog :size="22" aria-hidden="true" />
              <h3>Users</h3>
              <p class="muted">Logins and roles for event day.</p>
            </RouterLink>
          </li>
          <li v-if="canManage">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/settings`">
              <Settings :size="22" aria-hidden="true" />
              <h3>Club settings</h3>
              <p class="muted">Name, web address, cone penalty, car numbers.</p>
            </RouterLink>
          </li>
        </ul>
      </template>

      <p v-if="canAddClub"><RouterLink to="/clubs/new">Add another club</RouterLink></p>
      <p class="muted"><RouterLink to="/about">About this server</RouterLink></p>
    </template>
  </section>
</template>

<style scoped>
.sections {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
  padding: 0;
  list-style: none;
}
.section h2,
.section h3 {
  margin: var(--space-2) 0 var(--space-1);
  font-size: var(--font-size-3);
}
.section p {
  margin: 0;
}
.link {
  display: block;
  height: 100%;
  color: var(--color-text);
  text-decoration: none;
}
.link:hover {
  border-color: var(--color-accent);
}
.section p.soon {
  margin-top: var(--space-2);
  font-size: var(--font-size-1);
  color: var(--color-text-muted);
}
</style>
