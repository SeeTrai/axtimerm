// SPDX-License-Identifier: GPL-3.0-only

// Which address a phone should use to open a page (phase-08 P8.4).

/** Addresses that only work on the server's own screen. */
const LOCAL = /\/\/(localhost|127\.|\[::1\])/;

/**
 * The full address a phone can open for `path`. The page's own address works when it was opened
 * over the network; on the server's own screen ("localhost") the best network address from
 * `GET /lan` is used instead. Null when there is no network to share.
 * @param {{ origin: string, lanUrls: readonly string[], path: string }} input
 * @returns {string | null}
 */
export function phoneUrl({ origin, lanUrls, path }) {
  if (!LOCAL.test(origin)) return `${origin}${path}`;
  return lanUrls.length > 0 ? `${lanUrls[0]}${path}` : null;
}
