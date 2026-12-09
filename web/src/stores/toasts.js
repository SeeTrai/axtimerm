// SPDX-License-Identifier: AGPL-3.0-only
import { defineStore } from 'pinia';
import { ref } from 'vue';

/**
 * @typedef {object} Toast
 * @property {number} id
 * @property {string} message
 * @property {'info' | 'success' | 'error'} kind
 * @property {{ label: string, run: () => void }} [action] One button, such as Undo; pressing it
 *   runs it and closes the toast.
 */

/** Short messages that confirm an action or report a failure, shown by ToastHost. */
export const useToastsStore = defineStore('toasts', () => {
  /** @type {import('vue').Ref<Toast[]>} */
  const items = ref([]);
  let nextId = 1;

  /**
   * @param {string} message
   * @param {{ kind?: Toast['kind'], timeoutMs?: number, action?: Toast['action'] }} [options]
   *   Errors stay until dismissed.
   * @returns {number} The toast's id.
   */
  function push(message, { kind = 'info', timeoutMs = kind === 'error' ? 0 : 4000, action } = {}) {
    const id = nextId++;
    items.value = [...items.value.slice(-3), { id, message, kind, ...(action ? { action } : {}) }];
    if (timeoutMs > 0) setTimeout(() => dismiss(id), timeoutMs);
    return id;
  }

  /** @param {number} id */
  function dismiss(id) {
    items.value = items.value.filter((toast) => toast.id !== id);
  }

  return {
    items,
    push,
    dismiss,
    /** @param {string} message */
    success: (message) => push(message, { kind: 'success' }),
    /** @param {unknown} err */
    error: (err) => push(err instanceof Error ? err.message : String(err), { kind: 'error' }),
  };
});
