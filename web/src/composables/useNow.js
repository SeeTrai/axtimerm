// SPDX-License-Identifier: AGPL-3.0-only
import { onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * This device's clock, ticking every `intervalMs` while the component is mounted: for running
 * clocks on the display screens (P6.4).
 * @param {number} intervalMs
 */
export function useNow(intervalMs) {
  const now = ref(Date.now());
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  onMounted(() => {
    timer = setInterval(() => {
      now.value = Date.now();
    }, intervalMs);
  });
  onBeforeUnmount(() => {
    if (timer !== null) clearInterval(timer);
  });
  return now;
}
