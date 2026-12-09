// SPDX-License-Identifier: AGPL-3.0-only
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import * as demoApi from '../api/demo.js';

/** The demo club, if this install has one (for the banner, the Demo page and the demo timer). */
export const useDemoStore = defineStore('demo', () => {
  /** @type {import('vue').Ref<import('../api/demo.js').DemoInfo | null>} */
  const info = ref(null);
  /** @type {Promise<void> | null} */
  let loading = null;

  /** @param {{ force?: boolean }} [options] */
  function load({ force = false } = {}) {
    if (force) loading = null;
    loading ??= demoApi.fetchDemo().then(
      (res) => {
        info.value = res;
      },
      (err) => {
        loading = null;
        throw err;
      },
    );
    return loading;
  }

  /** @param {import('../api/demo.js').DemoInfo} res */
  function set(res) {
    info.value = res;
    loading = Promise.resolve();
  }

  const club = computed(() => info.value?.demo ?? null);
  /** @param {number | null | undefined} clubId */
  const isDemoClub = (clubId) => clubId != null && club.value?.clubId === clubId;

  return { info, club, load, set, isDemoClub };
});
