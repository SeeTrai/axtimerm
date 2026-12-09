// SPDX-License-Identifier: AGPL-3.0-only

// Browser-only, kept apart from printables.js so the server's unit tests can import that.

/**
 * Open a tab for a label right away, while the click still counts as the user's (browsers block
 * tabs opened later, after the save has answered), and point it at the label once saved.
 * @returns {{ show: (url: string) => void, cancel: () => void }}
 */
export function labelTab() {
  const tab = window.open('', '_blank');
  return {
    show(url) {
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
    },
    cancel() {
      tab?.close();
    },
  };
}
