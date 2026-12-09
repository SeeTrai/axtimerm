// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { BUILD } from '../version.js';

/**
 * @typedef {object} DbInfo
 * @property {string} path
 * @property {number} schemaVersion
 */

/**
 * `GET /health`: lets the web app, scripts and support staff see that the server is up.
 *
 * @param {object} deps
 * @param {string} deps.version
 * @param {() => number} deps.clock Epoch ms.
 * @param {number} deps.startedAt Epoch ms when the server booted.
 * @param {() => DbInfo | null} deps.getDbInfo
 * @returns {import('express').Router}
 */
export function healthRouter({ version, clock, startedAt, getDbInfo }) {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      version,
      node: process.version,
      // The commit and target of a single-executable build (P8.1); null when run from source.
      build: BUILD,
      uptimeSec: Math.floor((clock() - startedAt) / 1000),
      db: getDbInfo(),
    });
  });
  return router;
}
