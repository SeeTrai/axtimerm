// SPDX-License-Identifier: AGPL-3.0-only
import { onBeforeUnmount, ref, watch } from 'vue';
import * as timingApi from '../api/timing.js';
import { EVENTS } from '../realtime/socket.js';
import { joinStream } from '../realtime/stream.js';
import { RUNS_MESSAGES, removeRuns, upsertRuns } from '../timeKeeper.js';

/** @typedef {import('../runPages.js').ListRun} ListRun */

/** Runs per request when reading the whole event. */
const PAGE = 1000;

/**
 * Every finished run of an event, newest first, kept live by the public `runs` stream (P4B.8).
 * Each (re)sync of the stream reads the whole list again. Paging by offset can skip or repeat a
 * run when runs finish or go back to the queue during the read, so a read the stream interrupted
 * is done again (twice at most); the last one keeps the stream's version of the runs it touched
 * and never lists a run twice.
 * @param {import('vue').Ref<number | null>} eventId
 * @param {{ onError?: (code: string) => void, onSync?: () => void }} [options] `onSync` runs on
 *   each (re)sync of the stream.
 */
export function useAllRuns(eventId, { onError, onSync } = {}) {
  /** @type {import('vue').Ref<ListRun[]>} */
  const runs = ref([]);
  const loading = ref(false);
  /** Whether the whole list has been read once for this event (not just the recent runs). */
  const complete = ref(false);
  /** @type {(() => void) | null} */
  let leave = null;
  /** @type {{ touched: Set<number> } | null} */
  let reading = null;

  /** @param {number} id */
  async function readAll(id) {
    const read = { touched: new Set() };
    reading = read;
    loading.value = true;
    try {
      /** @type {Map<number, ListRun>} */
      let byId = new Map();
      for (let attempt = 0; attempt < 3; attempt++) {
        read.touched.clear();
        byId = new Map();
        let offset = 0;
        let total = Number.POSITIVE_INFINITY;
        while (offset < total) {
          const page = await timingApi.listRuns(id, { status: 'F', limit: PAGE, offset });
          if (reading !== read) return;
          total = page.total;
          offset += page.items.length;
          for (const r of page.items) byId.set(r.id, /** @type {ListRun} */ (r));
          if (page.items.length === 0) break;
        }
        if (read.touched.size === 0) break;
      }
      const all = [...byId.values()];
      const kept = runs.value.filter((r) => read.touched.has(r.id));
      runs.value = /** @type {ListRun[]} */ (
        upsertRuns(
          all.filter((r) => !read.touched.has(r.id)),
          kept,
        )
      );
      complete.value = true;
    } catch (err) {
      if (reading === read) onError?.(err instanceof Error ? err.message : String(err));
    } finally {
      if (reading === read) {
        reading = null;
        loading.value = false;
      }
    }
  }

  watch(
    eventId,
    (id) => {
      leave?.();
      leave = null;
      reading = null;
      runs.value = [];
      complete.value = false;
      if (id === null) return;
      leave = joinStream(id, 'runs', EVENTS.RUNS_INIT, RUNS_MESSAGES, {
        onInit: (s) => {
          // The snapshot is only the recent runs; show them while the rest loads.
          runs.value = /** @type {ListRun[]} */ (upsertRuns([], s.items));
          readAll(id);
          onSync?.();
        },
        onMessage: (name, m) => {
          const ids =
            name === EVENTS.RUNS_REMOVE ? m.ids : m.items.map((/** @type {ListRun} */ r) => r.id);
          for (const runId of ids) reading?.touched.add(runId);
          runs.value = /** @type {ListRun[]} */ (
            name === EVENTS.RUNS_REMOVE
              ? removeRuns(runs.value, m.ids)
              : upsertRuns(runs.value, m.items)
          );
        },
        onError: (code) => onError?.(code),
      });
    },
    { immediate: true },
  );

  onBeforeUnmount(() => {
    leave?.();
    reading = null;
  });

  return { runs, loading, complete };
}
