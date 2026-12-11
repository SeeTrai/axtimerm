// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';

/**
 * `GET /connect` (public, iOS plan A2): the first thing the AXti.me app asks after finding RM.
 * The same object comes with `system:hello` on every socket, and `system:status` when it
 * changes.
 *
 * @param {object} deps
 * @param {() => import('../services/connectInfo.js').ConnectInfo} deps.connectInfo
 * @returns {import('express').Router}
 */
export function connectRouter({ connectInfo }) {
  const router = Router();
  router.get('/connect', (_req, res) => {
    // The live event and its sync status change during the day: never cache.
    res.set('Cache-Control', 'no-store');
    res.json(connectInfo());
  });
  return router;
}
