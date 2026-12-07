// SPDX-License-Identifier: GPL-3.0-only
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../api/client.js';
import * as eventsApi from '../api/events.js';
import * as participantsApi from '../api/participants.js';
import { EVENTS } from '../realtime/socket.js';
import { joinStream } from '../realtime/stream.js';
import { removeEntry, upsertEntry } from '../registration.js';
import { useClubsStore } from '../stores/clubs.js';

/** @typedef {import('../api/participants.js').Participant} Participant */

/**
 * The event in the URL (`/c/:clubShort/events/:id`) and its entries, kept live by the `reg`
 * stream: the list from HTTP first, then the stream's snapshot and changes. Used by the check-in
 * and tech screens (P3.6), which only change entries one at a time.
 *
 * A write's response carries the stream `seq` of its change; `applyResult` applies it only when
 * the stream hasn't already brought that change or a newer one (see RegistrationView).
 */
export function useEventEntries() {
  const route = useRoute();
  const clubs = useClubsStore();
  const club = computed(() => clubs.byShort(String(route.params.clubShort)));

  const loading = ref(true);
  const error = ref('');
  /** @type {import('vue').Ref<import('../api/events.js').Event | null>} */
  const event = ref(null);
  /** @type {import('vue').Ref<Participant[]>} */
  const items = ref([]);
  /** @type {number | null} */
  let liveSeq = null;
  /** @type {(() => void) | null} */
  let leave = null;
  // Bumped on every load and on unmount, so a slow earlier load can't fill in a different event.
  let loadCount = 0;

  async function load() {
    const mine = ++loadCount;
    leave?.();
    leave = null;
    liveSeq = null;
    loading.value = true;
    error.value = '';
    event.value = null;
    items.value = [];
    try {
      await clubs.load();
      const { event: found } = await eventsApi.getEvent(Number(route.params.id));
      if (mine !== loadCount || found.clubId !== club.value?.id) return;
      event.value = found;
      leave = joinStream(found.id, 'reg', EVENTS.REG_INIT, [EVENTS.REG_UPSERT, EVENTS.REG_REMOVE], {
        onInit(snapshot) {
          liveSeq = snapshot.seq;
          items.value = snapshot.items;
        },
        onMessage(name, message) {
          liveSeq = message.seq;
          items.value =
            name === EVENTS.REG_REMOVE
              ? removeEntry(items.value, message.id)
              : upsertEntry(items.value, message.participant);
        },
        onError: (reason) => {
          liveSeq = null;
          error.value = `Live updates are off (${reason}). Reload the page to try again.`;
        },
      });
      const list = await participantsApi.listParticipants(found.id);
      if (mine !== loadCount) return;
      if (liveSeq === null) items.value = list.items;
    } catch (err) {
      if (mine !== loadCount) return;
      if (!(err instanceof ApiError && err.status === 404)) {
        error.value = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (mine === loadCount) loading.value = false;
    }
  }
  watch(() => [route.params.clubShort, route.params.id], load, { immediate: true });
  onBeforeUnmount(() => {
    loadCount++;
    leave?.();
    leave = null;
  });

  /**
   * Show a write's result unless the live stream already brought it or something newer.
   * @param {{ participant: Participant, seq: number }} result
   */
  function applyResult({ participant, seq }) {
    if (liveSeq === null || seq > liveSeq) items.value = upsertEntry(items.value, participant);
  }

  return { club, event, items, loading, error, applyResult };
}
