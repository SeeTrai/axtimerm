// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aClub } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

test('GET /clubs is public and returns only id, name and short name', async (t) => {
  const { url, running } = await startTestServer(t);
  assert.deepEqual((await apiClient(url).get('/clubs')).body, { items: [] });
  const club = aClub(running.db, { name: 'Bay Solo', shortName: 'bay-solo' });
  const res = await apiClient(url).get('/clubs');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { items: [{ id: club.id, name: 'Bay Solo', shortName: 'bay-solo' }] });
});
