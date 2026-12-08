// SPDX-License-Identifier: GPL-3.0-only
import { onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * The browser's "install this app" offer (P6.7), for an Install button on the results page.
 * Only browsers that fire `beforeinstallprompt` (Chrome, Edge, Android) offer it; elsewhere
 * `canInstall` stays false and people use the browser's own Add to Home Screen.
 */
export function useInstallPrompt() {
  /** @type {any} */
  let deferred = null;
  const canInstall = ref(false);

  /** @param {Event} e */
  function onPrompt(e) {
    e.preventDefault();
    deferred = e;
    canInstall.value = true;
  }
  function onInstalled() {
    deferred = null;
    canInstall.value = false;
  }

  onMounted(() => {
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('beforeinstallprompt', onPrompt);
    window.removeEventListener('appinstalled', onInstalled);
  });

  async function install() {
    if (!deferred) return;
    const prompt = deferred;
    deferred = null;
    canInstall.value = false;
    await prompt.prompt();
  }

  return { canInstall, install };
}
