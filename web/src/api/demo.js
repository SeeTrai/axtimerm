// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, post, put } from './client.js';

/**
 * @typedef {object} DemoInfo
 * @property {{ clubId: number, shortName: string, name: string, todayEventId: number | null, seasonYear: number | null } | null} demo
 * @property {boolean} adding
 * @property {{ running: boolean, eventId: number | null, speed: number, note: string }} timer
 * @property {string} [password] The demo logins' password (owner and demo admins only).
 * @property {{ username: string, role: string, displayName: string }[]} [logins]
 * @property {{ role: string, pin: string }[]} [pins] Today's event PINs.
 * @property {string} [message] What adding did.
 */

/** @returns {Promise<DemoInfo>} */
export const fetchDemo = () => get('/demo');

/** @param {string} today YYYY-MM-DD on this device. @returns {Promise<DemoInfo>} */
export const addDemo = (today) => post('/demo', { today });

/** @returns {Promise<DemoInfo>} */
export const removeDemo = () => del('/demo');

/** @param {{ running: boolean, speed?: number }} body @returns {Promise<DemoInfo>} */
export const setDemoTimer = (body) => put('/demo/timer', body);
