// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MsrError, msrClient } from '../../../src/integrations/msr/client.js';
import { MSR_ORG, MSR_PASSWORD, MSR_USER, startFakeMsr } from '../../helpers/fakeMsr.js';

const LOGIN = { username: MSR_USER, password: MSR_PASSWORD, organizationId: MSR_ORG };

test('reads the calendar with the login, the organization header and JSON', async (t) => {
  const fake = await startFakeMsr(t);
  const client = msrClient({ baseUrl: `${fake.url}/` });
  const events = await client.events(LOGIN);
  assert.equal(events.length, 4);
  assert.deepEqual(fake.state.requests, [
    {
      path: `/calendars/organization/${MSR_ORG}`,
      accept: 'application/vnd.pukkasoft+json',
      org: MSR_ORG,
      user: MSR_USER,
    },
  ]);
});

test('entries, attendees and members come from their own paths', async (t) => {
  const fake = await startFakeMsr(t);
  fake.state.answers['/events/E%201/assignments'] = { response: { assignments: [{ id: 'a' }] } };
  fake.state.answers['/events/E%201/attendees'] = { response: { attendees: [{ id: 'b' }] } };
  fake.state.answers['/members'] = { response: { members: [{ id: 'c' }] } };
  const client = msrClient({ baseUrl: fake.url });
  assert.deepEqual(await client.assignments(LOGIN, 'E 1'), [{ id: 'a' }]);
  assert.deepEqual(await client.attendees(LOGIN, 'E 1'), [{ id: 'b' }]);
  assert.deepEqual(await client.members(LOGIN), [{ id: 'c' }]);
  fake.state.answers['/members'] = { response: {} };
  assert.deepEqual(await client.members(LOGIN), [], 'no list is an empty list');
});

test('failures become messages a registrar can act on', async (t) => {
  const fake = await startFakeMsr(t);
  const client = msrClient({ baseUrl: fake.url });
  /** @param {Promise<unknown>} promise @param {RegExp} message @param {object} [details] */
  const rejects = (promise, message, details = {}) =>
    assert.rejects(promise, (err) => {
      assert.ok(err instanceof MsrError);
      assert.match(err.message, message);
      for (const [k, v] of Object.entries(details)) assert.equal(err[k], v);
      return true;
    });
  await rejects(client.events({ ...LOGIN, password: 'wrong' }), /username or password/, {
    status: 401,
  });
  await rejects(
    client.events({ ...LOGIN, organizationId: 'ORG-OTHER-0001' }),
    /no access to the organization/,
  );
  await rejects(client.assignments(LOGIN, 'nope'), /does not know that organization or event/);
  fake.state.failWith = 503;
  await rejects(client.events(LOGIN), /had a problem \(503\)/);
  fake.state.failWith = null;
  fake.state.answers[`/calendars/organization/${MSR_ORG}`] = ['not', 'wrapped'];
  await rejects(client.events(LOGIN), /form RM does not know/);
  fake.state.down = true;
  await rejects(client.events(LOGIN), /could not be reached/, { offline: true });
});

test('a request that takes too long is given up', async () => {
  const client = msrClient({
    baseUrl: 'http://msr.test/rest',
    timeoutMs: 5,
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  });
  await assert.rejects(client.events(LOGIN), /could not be reached/);
});
