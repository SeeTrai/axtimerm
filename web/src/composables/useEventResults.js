// SPDX-License-Identifier: GPL-3.0-only
import { onBeforeUnmount, ref, watch } from 'vue';
import { EVENTS } from '../realtime/socket.js';
import { joinStream } from '../realtime/stream.js';
import { mergeResults } from '../results.js';
import { RESULTS_MESSAGES } from '../timeKeeper.js';

/** @typedef {import('../results.js').ResultItem} ResultItem */
/** @typedef {import('../results.js').EventStats} EventStats */

/**
 * An event's drivers with their totals and places, and its TTOD block, kept live by the public
 * `results` stream (P6.1): the snapshot on each (re)join, then only the drivers that changed.
 * `updatedAt` is when the last snapshot or change arrived (device clock), for "updated 3 s ago".
 * @param {import('vue').Ref<number | null>} eventId
 * @param {{ onError?: (code: string) => void }} [options]
 */
export function useEventResults(eventId, { onError } = {}) {
  /** @type {import('vue').Ref<ResultItem[]>} */
  const items = ref([]);
  /** @type {import('vue').Ref<EventStats | null>} */
  const stats = ref(null);
  const loaded = ref(false);
  /** @type {import('vue').Ref<number | null>} */
  const updatedAt = ref(null);
  /** When the last full snapshot arrived (join, resync, registration change). */
  /** @type {import('vue').Ref<number | null>} */
  const snapshotAt = ref(null);
  /** @type {(() => void) | null} */
  let leave = null;

  watch(
    eventId,
    (id) => {
      leave?.();
      leave = null;
      items.value = [];
      stats.value = null;
      loaded.value = false;
      updatedAt.value = null;
      snapshotAt.value = null;
      if (id === null) return;
      leave = joinStream(id, 'results', EVENTS.RESULTS_INIT, RESULTS_MESSAGES, {
        onInit: (s) => {
          items.value = s.items;
          stats.value = s.stats ?? null;
          loaded.value = true;
          updatedAt.value = Date.now();
          snapshotAt.value = updatedAt.value;
        },
        onMessage: (_name, m) => {
          items.value = mergeResults(items.value, m.items);
          if (m.stats) stats.value = m.stats;
          updatedAt.value = Date.now();
        },
        onError: (code) => onError?.(code),
      });
    },
    { immediate: true },
  );

  onBeforeUnmount(() => leave?.());

  return { items, stats, loaded, updatedAt, snapshotAt };
}
