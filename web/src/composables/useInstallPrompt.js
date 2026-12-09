// SPDX-License-Identifier: AGPL-3.0-only
import { ref } from 'vue';

/**
 * The browser's "install this app" offer (P6.7), for an Install button on the results page.
 * Only browsers that fire `beforeinstallprompt` (Chrome, Edge, Android) offer it, and only on a
 * secure origin (https, or the server's own computer as localhost); elsewhere `canInstall` stays
 * false and people use the browser's own Add to Home Screen.
 *
 * The offer can come while someone is on another page, before the results page mounts, so
 * `captureInstallPrompt()` listens from app startup (main.js) and keeps it here for every page.
 */
/** @type {any} */
let deferred = null;
const canInstall = ref(false);
let listening = false;

/** Starts listening for the browser's offer. Call once at startup; later calls do nothing. */
export function captureInstallPrompt() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    canInstall.value = true;
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    canInstall.value = false;
  });
}

export function useInstallPrompt() {
  captureInstallPrompt();

  async function install() {
    if (!deferred) return;
    const prompt = deferred;
    deferred = null;
    canInstall.value = false;
    await prompt.prompt();
  }

  return { canInstall, install };
}
