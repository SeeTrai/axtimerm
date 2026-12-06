// SPDX-License-Identifier: GPL-3.0-only
import { get } from './client.js';

/** @typedef {{ id: number, name: string, shortName: string }} ClubSummary */

/** @returns {Promise<{ items: ClubSummary[] }>} */
export const listClubs = () => get('/clubs');
