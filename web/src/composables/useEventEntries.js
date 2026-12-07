// SPDX-License-Identifier: GPL-3.0-only
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../api/client.js';
import * as eventsApi from '../api/events.js';
import * as participantsApi from '../api/participants.js';
import * as workersApi from '../api/workers.js';
import { EVENTS } from '../realtime/socket.js';
import { joinStream } from '../realtime/stream.js';
import { REG_MESSAGES, removeEntry, upsertEntry } from '../registration.js';
import { useClubsStore } from '../stores/clubs.js';
import { removeWorker, removeWorkersOf, upsertWorker } from '../workers.js';

/** @typedef {import('../api/participants.js').Participant} Participant */

/**
 * The event in the URL (`/c/:clubShort/events/:id`) and its entries, kept live by the `reg`
 * stream: the list from HTTP first, then the stream's snapshot and changes. Used by the check-in
 * and tech screens (P3.6), which only change entries one at a time.
 *
 * A write's response carries the stream `seq` of its change; `applyResult` applies it only when
 * the stream hasn't already brought that change or a newer one (see RegistrationView).
 *
 * `withWorkers` also loads the club's worker stations (P3.7); worker check-ins always follow the
 * stream.
 * @param {{ withWorkers?: boolean }} [options]
 */
export function useEventEntries({ withWorkers = false } = {}) {
  const route = useRoute();
  const clubs = useClubsStore();
  const club = computed(() => clubs.byShort(String(route.params.clubShort)));

  const loading = ref(true);
  const error = ref('');
  /** @type {import('vue').Ref<import('../api/events.js').Event | null>} */
  const event = ref(null);
  /** @type {import('vue').Ref<Participant[]>} */
  const items = ref([]);
  /** Worker station check-ins (P3.7), which share the `reg` stream. */
  /** @type {import('vue').Ref<import('../api/workers.js').WorkerCheckin[]>} */
  const workers = ref([]);
  /** @type {import('vue').Ref<string[]>} */
  const stations = ref([]);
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
    workers.value = [];
    try {
      await clubs.load();
      const { event: found } = await eventsApi.getEvent(Number(route.params.id));
      if (mine !== loadCount || found.clubId !== club.value?.id) return;
      event.value = found;
      leave = joinStream(found.id, 'reg', EVENTS.REG_INIT, REG_MESSAGES, {
        onInit(snapshot) {
          liveSeq = snapshot.seq;
          items.value = snapshot.items;
          workers.value = snapshot.workers ?? [];
        },
        onMessage(name, message) {
          liveSeq = message.seq;
          if (name === EVENTS.REG_REMOVE) {
            items.value = removeEntry(items.value, message.id);
            workers.value = removeWorkersOf(workers.value, message.id);
          } else if (name === EVENTS.REG_UPSERT) {
            items.value = upsertEntry(items.value, message.participant);
          } else if (name === EVENTS.REG_WORKER_UPSERT) {
            workers.value = upsertWorker(workers.value, message.checkin);
          } else if (name === EVENTS.REG_WORKER_REMOVE) {
            workers.value = removeWorker(workers.value, message.id);
          }
        },
        onError: (reason) => {
          liveSeq = null;
          error.value = `Live updates are off (${reason}). Reload the page to try again.`;
        },
      });
      const [list, workerList] = await Promise.all([
        participantsApi.listParticipants(found.id),
        withWorkers ? workersApi.listWorkerCheckins(found.id) : null,
      ]);
      if (mine !== loadCount) return;
      if (workerList) stations.value = workerList.stations;
      if (liveSeq === null) {
        items.value = list.items;
        if (workerList) workers.value = workerList.items;
      }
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

  /**
   * The same for a worker check-in write: the new or changed check-in, or the id of a deleted one.
   * @param {{ checkin?: import('../api/workers.js').WorkerCheckin, id?: number, seq: number }} result
   */
  function applyWorkerResult({ checkin, id, seq }) {
    if (liveSeq !== null && seq <= liveSeq) return;
    if (checkin) workers.value = upsertWorker(workers.value, checkin);
    else if (id !== undefined) workers.value = removeWorker(workers.value, id);
  }

  return {
    club,
    event,
    items,
    workers,
    stations,
    loading,
    error,
    applyResult,
    applyWorkerResult,
  };
}
