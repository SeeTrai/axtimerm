// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { msrRepo } from '../../../src/db/repos/msr.js';
import { MsrError, msrClient } from '../../../src/integrations/msr/client.js';
import { createMsrIntegration } from '../../../src/integrations/msr/index.js';
import { secretBox } from '../../../src/integrations/secretBox.js';
import { aClub } from '../../builders.js';
import { testDb } from '../../helpers/db.js';

test('a key problem shows in the status and stops MSR, but nothing else', async (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const other = aClub(db);
  let loads = 0;
  const msr = createMsrIntegration({
    db,
    client: msrClient({ baseUrl: 'http://127.0.0.1:9/rest' }),
    box: secretBox(() => {
      loads += 1;
      throw new Error('secret.key is not a key RM made');
    }),
  });
  assert.equal(msr.status(other.id).on, false, 'a club with MSR off needs no key');
  assert.equal(loads, 0);
  msrRepo(db).set(club.id, { username: 'u', passwordSealed: 'v1:xyz', organizationId: 'ORG-1' });
  const status = msr.status(club.id);
  assert.equal(status.on, true);
  assert.equal(status.passwordReadable, false);
  assert.match(status.keyProblem, /can't read its key for saved passwords: secret.key is not/);
  /** @param {unknown} err */
  const isKeyProblem = (err) => err instanceof MsrError && /its key/.test(err.message);
  const login = { username: 'u', password: 'p', organizationId: 'ORG-0000-0001' };
  assert.throws(() => msr.save(club.id, login), isKeyProblem);
  assert.throws(() => msr.save(club.id, { ...login, password: null }), isKeyProblem);
  await assert.rejects(msr.listEvents(club.id), isKeyProblem);
});
