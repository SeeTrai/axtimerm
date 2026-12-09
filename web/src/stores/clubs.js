// SPDX-License-Identifier: AGPL-3.0-only
import { defineStore } from 'pinia';
import { ref } from 'vue';
import * as clubsApi from '../api/clubs.js';

/** The clubs on this install (public list), to map `/c/:clubShort` to an id. */
export const useClubsStore = defineStore('clubs', () => {
  /** @type {import('vue').Ref<import('../api/clubs.js').ClubSummary[]>} */
  const items = ref([]);
  /** @type {Promise<void> | null} */
  let loading = null;

  /** @param {{ force?: boolean }} [options] */
  function load({ force = false } = {}) {
    if (force) loading = null;
    loading ??= clubsApi.listClubs().then(
      (res) => {
        items.value = res.items;
      },
      (err) => {
        loading = null; // let the next call try again
        throw err;
      },
    );
    return loading;
  }

  /** @param {string} shortName */
  const byShort = (shortName) => items.value.find((c) => c.shortName === shortName) ?? null;
  /** @param {number | null | undefined} id */
  const byId = (id) => items.value.find((c) => c.id === id) ?? null;

  return { items, load, byShort, byId };
});
