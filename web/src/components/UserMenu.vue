<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { LogIn, LogOut, UserRound } from '@lucide/vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';

const auth = useAuthStore();
const router = useRouter();

async function logout() {
  await auth.logout();
  router.push('/');
}
</script>

<template>
  <div class="user-menu">
    <template v-if="auth.loggedIn">
      <RouterLink to="/account/password" class="user-name" data-testid="user-name">
        <UserRound :size="16" aria-hidden="true" />
        <span class="label">{{ auth.me.user?.displayName || auth.me.user?.username }}</span>
      </RouterLink>
      <button class="btn-link" type="button" @click="logout">
        <LogOut :size="16" aria-hidden="true" /> <span class="label">Log out</span>
      </button>
    </template>
    <RouterLink v-else-if="!auth.needsSetup" to="/login" class="user-name">
      <LogIn :size="16" aria-hidden="true" /> <span>Log in</span>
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
/* Phones: icons only; the text stays for screen readers. */
@media (max-width: 40rem) {
  .label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .user-name,
  .btn-link {
    min-width: var(--tap-target);
    min-height: var(--tap-target);
    justify-content: center;
  }
}
</style>
