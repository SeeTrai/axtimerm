// SPDX-License-Identifier: AGPL-3.0-only
import { onBeforeUnmount, ref, watch } from 'vue';
import { EVENTS } from '../realtime/socket.js';
import { joinStream } from '../realtime/stream.js';
import { loadResultsCache, mergeResults, saveResultsCache } from '../results.js';
import { RESULTS_MESSAGES } from '../timeKeeper.js';

/** @typedef {import('../results.js').ResultItem} ResultItem */
/** @typedef {import('../results.js').EventStats} EventStats */

/**
 * An event's drivers with their totals and places, and its TTOD block, kept live by the public
 * `results` stream (P6.1): the snapshot on each (re)join, then only the drivers that changed.
 * `updatedAt` is when the last snapshot or change arrived (device clock), for "updated 3 s ago".
 * The last results are kept on the device (P6.7), so a page opened offline shows them at once,
 * with their time, until the stream is back.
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
  /** @type {ReturnType<typeof setTimeout> | null} */
  let saveTimer = null;
  const storage = typeof localStorage === 'undefined' ? null : localStorage;

  /** The event the current results belong to (eventId has already moved on in the watcher). */
  /** @type {number | null} */
  let shownId = null;

  /** Writes the kept copy now. */
  function save() {
    const id = shownId;
    if (id === null || updatedAt.value === null) return;
    saveResultsCache(storage, {
      eventId: id,
      items: items.value,
      stats: stats.value,
      at: updatedAt.value,
    });
  }

  /** Keeps the results on the device, at most once a second while times pour in. */
  function scheduleSave() {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      save();
    }, 1000);
  }

  /** Writes a pending copy before the results it holds go away. */
  function flush() {
    if (saveTimer === null) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    save();
  }

  watch(
    eventId,
    (id) => {
      leave?.();
      leave = null;
      flush();
      shownId = id;
      items.value = [];
      stats.value = null;
      loaded.value = false;
      updatedAt.value = null;
      snapshotAt.value = null;
      if (id === null) return;
      const cached = loadResultsCache(storage, id);
      if (cached) {
        items.value = cached.items;
        stats.value = cached.stats;
        loaded.value = true;
        updatedAt.value = cached.at;
      }
      leave = joinStream(id, 'results', EVENTS.RESULTS_INIT, RESULTS_MESSAGES, {
        onInit: (s) => {
          items.value = s.items;
          stats.value = s.stats ?? null;
          loaded.value = true;
          updatedAt.value = Date.now();
          snapshotAt.value = updatedAt.value;
          scheduleSave();
        },
        onMessage: (_name, m) => {
          items.value = mergeResults(items.value, m.items);
          if (m.stats) stats.value = m.stats;
          updatedAt.value = Date.now();
          scheduleSave();
        },
        onError: (code) => onError?.(code),
      });
    },
    { immediate: true },
  );

  // A reload or a closed tab doesn't unmount components, so write a pending copy then too.
  const onPageHide = () => flush();
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide);

  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
    leave?.();
    flush();
  });

  return { items, stats, loaded, updatedAt, snapshotAt };
}
