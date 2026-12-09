// SPDX-License-Identifier: AGPL-3.0-only
// Runs an endless event day against a database file, for timing-crash.test.js: queue a car, finish
// it, call a late cone now and then. Prints one line per operation the service acknowledged, so
// the test knows what must survive when it kills this process.
//   node timing-crash-child.js <db file> <event id> <participant ids, comma separated>
import { openDatabase } from '../../src/db/sqlite.js';
import { createTimingService } from '../../src/services/timing.js';

const [file, eventArg, idsArg] = process.argv.slice(2);
const eventId = Number(eventArg);
const ids = idsArg.split(',').map(Number);
const db = openDatabase(file);
const timing = createTimingService({ db });
const who = { actor: 'crash-test' };

for (let i = 0; ; i++) {
  const participantId = ids[i % ids.length];
  timing.apply(eventId, 'queueAdd', { participantId, session: 1 }, who);
  const done = timing.apply(eventId, 'finishNext', { rawMs: 45000 + ((i * 337) % 9000) }, who);
  if (done.ok) process.stdout.write(`finish ${done.matchedRunId}\n`);
  if (done.ok && i % 3 === 0) {
    const cones = timing.apply(
      eventId,
      'setCones',
      { runId: done.matchedRunId, station: 4, cones: 1 },
      { actor: 'cones' },
    );
    if (cones.ok) process.stdout.write(`cones ${done.matchedRunId}\n`);
  }
}
