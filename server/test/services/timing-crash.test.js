// SPDX-License-Identifier: AGPL-3.0-only
// What a power cut or crash in the middle of an event leaves behind. A child process times cars
// against a real database file and is killed (SIGKILL: no cleanup, like pulling the plug on the
// process). Everything the service acknowledged must be in the database, the file must be sound,
// and a restarted service must carry on from it. The in-memory copy of the event only changes
// after SQLite has committed, so there is nothing in memory that the database doesn't have.
// (A real power cut also loses what the OS hadn't flushed; synchronous = FULL covers that, see
// db/sqlite.js.)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { eventStatsRepo } from '../../src/db/repos/eventStats.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';

const CHILD = fileURLToPath(new URL('../helpers/timing-crash-child.js', import.meta.url));

/** @param {import('../../src/db/sqlite.js').Db} db @param {number} eventId */
const stored = (db, eventId) => ({
  runs: runsRepo(db).listByEvent(eventId),
  results: [...participantsRepo(db).resultsByEvent(eventId)].sort((a, b) => a[0] - b[0]),
  stats: eventStatsRepo(db).get(eventId),
});

/**
 * Starts the child, waits for `acks` acknowledged operations, then kills it.
 * @param {string} file @param {number} eventId @param {number[]} ids @param {number} acks
 */
async function runAndKill(file, eventId, ids, acks) {
  const child = spawn(process.execPath, [CHILD, file, String(eventId), ids.join(',')], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  /** @type {string[]} */
  const lines = [];
  let rest = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (/** @type {string} */ chunk) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop() ?? '';
    lines.push(...parts);
    if (lines.length >= acks && child.exitCode === null) child.kill('SIGKILL');
  });
  const [, signal] = await once(child, 'exit');
  assert.equal(signal, 'SIGKILL', 'the child was killed, not finished');
  return lines;
}

test('killing the server mid-event loses nothing it acknowledged, and it carries on after', async (t) => {
  const db = testDb(t, { clock: Date.now });
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { conePenaltyMs: 2000 });
  const ids = Array.from({ length: 20 }, (_, i) =>
    aParticipant(db, event.id, {
      carNumber: String(i + 1),
      className: i % 2 ? 'SS' : 'STR',
      paxIndexE4: i % 2 ? 8570 : 8300,
    }),
  );

  for (const round of [1, 2]) {
    const acked = await runAndKill(db.path, event.id, ids, 150);
    const label = `after kill ${round}`;

    assert.equal(db.raw.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok', label);
    const runs = new Map(
      runsRepo(db)
        .listByEvent(event.id)
        .map((r) => [r.id, r]),
    );
    for (const line of acked) {
      const [kind, id] = line.split(' ');
      const run = runs.get(Number(id));
      assert.equal(run?.status, 'F', `${label}: acknowledged ${line} is stored`);
      if (kind === 'cones') assert.equal(run?.cones, 1, `${label}: acknowledged ${line} is stored`);
    }

    // A fresh service (the server after a restart) finds the stored results already right...
    const before = stored(db, event.id);
    const restarted = createTimingService({ db });
    assert.equal(restarted.apply(event.id, 'recalc', {}, { actor: 'check' }).ok, true);
    assert.deepEqual(stored(db, event.id), before, `${label}: stored results match a rescore`);
    // ...and keeps timing: the car the kill left queued, if any, is next.
    restarted.apply(event.id, 'queueAdd', { participantId: ids[0], session: 1 }, { actor: 'k' });
    const next = restarted.apply(event.id, 'finishNext', { rawMs: 44000 }, { actor: 'k' });
    assert.equal(next.ok, true, label);
  }
});
