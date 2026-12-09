// SPDX-License-Identifier: AGPL-3.0-only
import { ref, watch } from 'vue';
import * as eventsApi from '../api/events.js';

/** How long fetched season ranks are good for before a driver row asks again. */
const FRESH_MS = 30_000;

/**
 * Season places of the event's members (phase-07 P7.3), for the driver rows on the results and
 * announcer pages. Fetched only when a row opens (most visitors never open one), then at most
 * every 30 s while times come in. A failed fetch leaves the rows without a season line.
 * @param {import('vue').Ref<number | null>} eventId
 * @param {{ now?: () => number }} [options]
 */
export function useSeasonRanks(eventId, { now = Date.now } = {}) {
  /** @type {import('vue').Ref<Map<number, import('../api/events.js').SeasonRank>>} */
  const ranks = ref(new Map());
  let fetchedAt = -Infinity;
  let pending = false;

  async function refresh() {
    const id = eventId.value;
    if (id === null || pending || now() - fetchedAt < FRESH_MS) return;
    pending = true;
    try {
      const { items } = await eventsApi.getSeasonRanks(id);
      if (eventId.value !== id) return;
      ranks.value = new Map(items.map((r) => [r.participantId, r]));
      fetchedAt = now();
    } catch {
      // The season line is extra: the row still shows the event.
    } finally {
      pending = false;
    }
  }

  watch(eventId, () => {
    ranks.value = new Map();
    fetchedAt = -Infinity;
  });

  return { ranks, refresh };
}
