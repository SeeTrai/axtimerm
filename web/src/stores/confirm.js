// SPDX-License-Identifier: AGPL-3.0-only
import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * @typedef {object} ConfirmRequest
 * @property {string} title
 * @property {string} message
 * @property {string} [confirmLabel] Defaults to "OK".
 * @property {boolean} [danger] Style the confirm button as destructive.
 */

/**
 * One app-wide confirm dialog (ConfirmHost). `ask()` resolves true when confirmed and false when
 * cancelled or closed with Escape.
 */
export const useConfirmStore = defineStore('confirm', () => {
  /** @type {import('vue').Ref<ConfirmRequest | null>} */
  const current = ref(null);
  /** @type {((value: boolean) => void) | null} */
  let resolveCurrent = null;

  /** @param {ConfirmRequest} request @returns {Promise<boolean>} */
  function ask(request) {
    resolveCurrent?.(false);
    current.value = request;
    return new Promise((resolve) => {
      resolveCurrent = resolve;
    });
  }

  /** @param {boolean} value */
  function answer(value) {
    resolveCurrent?.(value);
    resolveCurrent = null;
    current.value = null;
  }

  return { current, ask, answer };
});
