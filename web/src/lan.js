// SPDX-License-Identifier: AGPL-3.0-only

// Which address a phone should use to open a page (phase-08 P8.4).

/**
 * Addresses a phone may not be able to open: the server's own screen (localhost), and
 * `<name>.local`, which some Android phones can't look up. For these the QR code uses an IP
 * address from `GET /lan` instead.
 */
const LOCAL = /\/\/(localhost|127\.|\[::1\])/;
const MDNS = /\/\/[^/:]+\.local(:|\/|$)/i;

/**
 * The full address a phone can open for `path`. The page's own address works when it was opened
 * by IP address over the network; on the server's own screen ("localhost") or by its `.local`
 * name, the best network address from `GET /lan` is used instead. Null when there is no network to share.
 * @param {{ origin: string, lanUrls: readonly string[], path: string }} input
 * @returns {string | null}
 */
export function phoneUrl({ origin, lanUrls, path }) {
  if (!LOCAL.test(origin) && !MDNS.test(origin)) return `${origin}${path}`;
  if (lanUrls.length > 0) return `${lanUrls[0]}${path}`;
  // The .local name still works on most phones; better than no QR code.
  return MDNS.test(origin) ? `${origin}${path}` : null;
}
