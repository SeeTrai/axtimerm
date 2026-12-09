// SPDX-License-Identifier: AGPL-3.0-only
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../api/events.js';
import { useClubsStore } from '../stores/clubs.js';

/**
 * The club and event named by a public event route (`/c/:clubShort/events/:id/...`), loaded once
 * and again when the id changes (P6.4). An event of another club counts as not found.
 */
export function useEventPage() {
  const route = useRoute();
  const clubs = useClubsStore();
  const club = computed(() => clubs.byShort(String(route.params.clubShort)));
  const loading = ref(true);
  const error = ref('');
  /** @type {import('vue').Ref<import('../api/events.js').Event | null>} */
  const event = ref(null);
  const eventId = computed(() => event.value?.id ?? null);
  let loadCount = 0;

  /** @param {string} code */
  const showError = (code) => {
    error.value = code === 'forbidden' ? 'You can’t see this event.' : code;
  };

  async function load() {
    const mine = ++loadCount;
    loading.value = true;
    error.value = '';
    event.value = null;
    try {
      await clubs.load();
      const { event: got } = await eventsApi.getEvent(Number(route.params.id));
      if (mine !== loadCount || got.clubId !== club.value?.id) return;
      event.value = got;
    } catch (err) {
      if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (mine === loadCount) loading.value = false;
    }
  }

  onMounted(load);
  onBeforeUnmount(() => {
    loadCount++;
  });
  watch(() => route.params.id, load);

  return { club, event, eventId, loading, error, showError };
}
