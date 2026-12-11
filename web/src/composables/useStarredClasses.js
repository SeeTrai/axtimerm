// SPDX-License-Identifier: AGPL-3.0-only
import { ref, watch } from 'vue';
import { loadStarredClasses, toggleStarredClass } from '../classPins.js';

/**
 * The classes starred on this device for a club (leaderboards' class views), and a toggle that
 * keeps the choice in localStorage. No login: the stars belong to the device, not a person.
 * @param {import('vue').Ref<string> | (() => string)} clubShort
 */
export function useStarredClasses(clubShort) {
  /** @type {Storage | null} */
  let storage = null;
  try {
    // Reading localStorage itself throws where a browser blocks site storage: stars then last
    // only while the page is open.
    storage = typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    storage = null;
  }
  const read = () => (typeof clubShort === 'function' ? clubShort() : clubShort.value);
  /** @type {import('vue').Ref<string[]>} */
  const starred = ref(loadStarredClasses(storage, read()));
  watch(read, (short) => {
    starred.value = loadStarredClasses(storage, short);
  });
  /** @param {string} key */
  const toggle = (key) => {
    starred.value = toggleStarredClass(starred.value, key, storage, read());
  };
  return { starred, toggle };
}
