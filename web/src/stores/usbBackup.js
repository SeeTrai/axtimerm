// SPDX-License-Identifier: AGPL-3.0-only
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import * as usbApi from '../api/usbBackup.js';

const POLL_MS = 5000;

/**
 * The USB live backup's status, for the red bar on operator screens, the event home line and the
 * Backups page. Checked every few seconds while any of them is on screen (there is no socket
 * stream for it; the answer is cheap).
 */
export const useUsbBackupStore = defineStore('usbBackup', () => {
  /** @type {import('vue').Ref<import('../api/usbBackup.js').UsbBackupStatus | null>} */
  const status = ref(null);
  let watchers = 0;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;

  async function load() {
    try {
      status.value = (await usbApi.getUsbBackup()).status;
    } catch {
      // Signed out or the server is away: keep what we had, the next check tries again.
    }
  }

  /** @param {import('../api/usbBackup.js').UsbBackupStatus} next */
  function set(next) {
    status.value = next;
  }

  /** Starts checking; returns the function that stops this watcher. */
  function watch() {
    watchers++;
    if (watchers === 1) {
      load();
      timer = setInterval(() => {
        if (document.visibilityState === 'visible') load();
      }, POLL_MS);
    }
    return () => {
      watchers--;
      if (watchers === 0) clearInterval(timer);
    };
  }

  const warning = computed(() => Boolean(status.value?.warning));
  return { status, warning, load, set, watch };
});
