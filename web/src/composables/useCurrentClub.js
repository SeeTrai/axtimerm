// SPDX-License-Identifier: AGPL-3.0-only
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useClubsStore } from '../stores/clubs.js';

/**
 * The club the shell shows: the one in the URL (`/c/:clubShort`), else the logged-in user's club,
 * else the only club on the install. Null when none of those apply (for example the chooser).
 */
export function useCurrentClub() {
  const route = useRoute();
  const auth = useAuthStore();
  const clubs = useClubsStore();

  // Logging in or out (including finishing setup, which creates the first club) can change which
  // clubs exist and apply, so a change refetches instead of reusing the cached list.
  watch(
    () => auth.loggedIn,
    (_now, before) => clubs.load({ force: before !== undefined }).catch(() => {}),
    { immediate: true },
  );

  return computed(() => {
    const short = route.params.clubShort;
    if (typeof short === 'string') return clubs.byShort(short);
    if (auth.me.clubId != null) return clubs.byId(auth.me.clubId);
    return clubs.items.length === 1 ? clubs.items[0] : null;
  });
}
