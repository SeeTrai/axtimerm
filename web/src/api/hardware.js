// SPDX-License-Identifier: AGPL-3.0-only
import { get, post, put } from './client.js';

// The hardware API (phase 5, P5.5): one timer per install, feeding the live event.

/** @typedef {import('../hardware.js').HardwareStatus} HardwareStatus */
/** @typedef {{ status: HardwareStatus, live: { id: number, name: string, numberOfSplits: number } | null }} HardwareReply */

/** @returns {Promise<HardwareReply>} */
export const getHardware = () => get('/hardware');

/** @returns {Promise<{ ports: { path: string, manufacturer?: string }[], error?: string }>} */
export const listPorts = () => get('/hardware/ports');

/**
 * @param {import('../hardware.js').HardwareSettings} settings
 * @returns {Promise<HardwareReply>}
 */
export const saveHardware = (settings) => put('/hardware', settings);

/**
 * @param {'start' | 'stop' | 'restart' | 'reset-start' | 'reset-finish' | 'reset-all'} action
 * @returns {Promise<HardwareReply>}
 */
export const hardwareAction = (action) => post(`/hardware/${action}`, {});

/** @returns {Promise<{ items: { name: string, size: number, modifiedAt: number }[] }>} */
export const listCaptures = () => get('/hardware/captures');

/** @param {string} name */
export const captureUrl = (name) => `/api/v1/hardware/captures/${encodeURIComponent(name)}`;

/**
 * @param {string} file
 * @param {1 | 5 | 'instant'} speed
 * @returns {Promise<HardwareReply>}
 */
export const replay = (file, speed) => post('/hardware/replay', { file, speed });
