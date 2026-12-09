// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { LOCAL_URL } from '../lan.js';

/**
 * `GET /lan` (public, P8.4): the addresses a phone can use to reach this server, best first, and
 * the `axtime.local` address when it is answered. The event home page turns the first one into a
 * QR code. Only addresses on the local network, which anyone on it can see anyway.
 *
 * @param {object} deps
 * @param {() => string[]} deps.getLanUrls
 * @param {() => string | null} deps.getMdnsUrl
 * @returns {import('express').Router}
 */
export function lanRouter({ getLanUrls, getMdnsUrl }) {
  const router = Router();
  router.get('/lan', (_req, res) => {
    // Addresses change when the laptop moves to another network: never cache.
    res.set('Cache-Control', 'no-store');
    res.json({
      urls: getLanUrls().filter((url) => !LOCAL_URL.test(url)),
      mdnsUrl: getMdnsUrl(),
    });
  });
  return router;
}
