// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import {
  aClub,
  aMember,
  anEvent,
  aParticipant,
  aSeason,
  aUser,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db);
  const other = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Round 1' });
  const member = aMember(db, club.id, { clubMemberNo: 'M-77' });
  aParticipant(db, event.id, {
    carNumber: '1',
    firstName: 'Ada',
    lastName: 'Lane',
    memberId: member.id,
  });
  aParticipant(db, event.id, { carNumber: '2', firstName: 'Bea', lastName: 'Moss' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['keeper', 'time_keeper', club.id],
    ['reg', 'registrar', club.id],
    ['away', 'club_admin', other.id],
  ])) {
    aUser(db, { clubId, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const keeper = await loginAs('keeper');
  for (const [carNumber, rawMs] of /** @type {const} */ ([
    ['1', 46_123],
    ['2', 45_000],
  ])) {
    assert.equal((await keeper.post(`/events/${event.id}/queue`, { carNumber })).status, 201);
    assert.equal((await keeper.post(`/events/${event.id}/finish`, { rawMs })).status, 200);
  }
  /**
   * A raw GET (the files aren't JSON).
   * @param {string} path
   * @param {string | null} cookie
   */
  const get = (path, cookie) =>
    fetch(`${url}/api/v1${path}`, { headers: cookie ? { cookie } : {} });
  return { event, loginAs, keeper, get };
}

test('exports need results.publish for the event’s club', async (t) => {
  const { event, loginAs, get } = await setup(t);
  for (const path of ['export.csv', 'runs.csv', 'export.html']) {
    const url = `/events/${event.id}/${path}`;
    assert.equal((await get(url, null)).status, 401, path);
    assert.equal((await get(url, (await loginAs('reg')).cookie)).status, 403, path);
    assert.equal((await get(url, (await loginAs('away')).cookie)).status, 403, path);
  }
  assert.equal(
    (await get('/events/9999/export.csv', (await loginAs('keeper')).cookie)).status,
    404,
  );
});

test('results CSV: boards, penalty column, member numbers, validation', async (t) => {
  const { event, keeper, get } = await setup(t);
  const bad = await get(`/events/${event.id}/export.csv?board=season`, keeper.cookie);
  assert.equal(bad.status, 400);
  assert.equal(/** @type {any} */ (await bad.json()).error.code, 'validation');
  assert.equal(
    (await get(`/events/${event.id}/export.csv?penaltyColumn=both`, keeper.cookie)).status,
    400,
  );

  const res = await get(`/events/${event.id}/export.csv`, keeper.cookie);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^text\/csv/);
  assert.match(
    res.headers.get('content-disposition') ?? '',
    /attachment; filename=".*round-1-overall\.csv"/,
  );
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM for Excel');
  const lines = bytes.subarray(3).toString('utf8').trimEnd().split('\r\n');
  assert.equal(
    lines[0],
    'FirstName,LastName,MemberNumber,CarNumber,Car,Class,Best,Best Indexed,ClassRank,IndexRank,OverallRank,Rookie,Run 1',
  );
  assert.match(lines[1], /^Bea,Moss,,2,,SS,45\.000,/);
  assert.match(lines[2], /^Ada,Lane,M-77,1,,SS,46\.123,.*,46\.123$/);

  const separate = await (
    await get(`/events/${event.id}/export.csv?board=class&penaltyColumn=separate`, keeper.cookie)
  ).text();
  assert.match(separate, /Run 1,Run 1 Pen\r\n/);
});

test('all runs CSV and the HTML export', async (t) => {
  const { event, keeper, get } = await setup(t);
  const runs = await (await get(`/events/${event.id}/runs.csv`, keeper.cookie)).text();
  assert.match(runs, /\r\n1,1,1,1,Ada,Lane,SS,46\.123,0,,46\.123,/);
  assert.equal((await get(`/events/${event.id}/runs.csv?x=1`, keeper.cookie)).status, 400);

  const res = await get(`/events/${event.id}/export.html`, keeper.cookie);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^text\/html/);
  const html = await res.text();
  assert.match(html, /<h1>Round 1<\/h1>/);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.doesNotMatch(html, /M-77/);
});
