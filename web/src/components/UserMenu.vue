<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { LogIn, LogOut, UserRound, Users } from '@lucide/vue';
import { computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useClubsStore } from '../stores/clubs.js';

const auth = useAuthStore();
const clubs = useClubsStore();
const router = useRouter();

// Until the P1.5 navigation exists, admins reach the Users page from here. The owner has no club
// of their own, so the link only shows for them when the install has exactly one club.
const usersLink = computed(() => {
  if (!auth.can('club.manage')) return null;
  const club =
    auth.me.clubId != null
      ? clubs.byId(auth.me.clubId)
      : clubs.items.length === 1
        ? clubs.items[0]
        : null;
  return club ? `/c/${club.shortName}/admin/users` : null;
});
watch(
  () => auth.loggedIn,
  (loggedIn) => {
    if (loggedIn) clubs.load({ force: true }).catch(() => {});
  },
  { immediate: true },
);

async function logout() {
  await auth.logout();
  router.push('/');
}
</script>

<template>
  <div class="user-menu">
    <template v-if="auth.loggedIn">
      <RouterLink v-if="usersLink" :to="usersLink" class="user-name">
        <Users :size="16" aria-hidden="true" /> Users
      </RouterLink>
      <RouterLink to="/account/password" class="user-name" data-testid="user-name">
        <UserRound :size="16" aria-hidden="true" />
        {{ auth.me.user?.displayName || auth.me.user?.username }}
      </RouterLink>
      <button class="btn-link" type="button" @click="logout">
        <LogOut :size="16" aria-hidden="true" /> Log out
      </button>
    </template>
    <RouterLink v-else-if="!auth.needsSetup" to="/login" class="user-name">
      <LogIn :size="16" aria-hidden="true" /> Log in
    </RouterLink>
  </div>
</template>

<style scoped>
.user-menu {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  font-size: var(--font-size-1);
}
.user-name,
.btn-link {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.user-name {
  color: var(--color-text);
  text-decoration: none;
}
</style>
