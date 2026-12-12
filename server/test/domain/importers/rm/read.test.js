// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRmDate, readRmBackup } from '../../../../src/domain/importers/rm/read.js';
import { aSmallRmBackup, rmBackupBuilder, rmBackupFiles } from '../../../helpers/rmBackup.js';

/** @param {ReturnType<typeof rmBackupBuilder>} b */
function read(b) {
  const result = readRmBackup(rmBackupFiles(b.docs));
  assert.ok(result.ok, 'problem' in result ? result.problem : '');
  return result;
}

/** @param {import('../../../../src/domain/importers/rm/read.js').RmReadReport} report */
const codes = (report) => Object.fromEntries(report.warnings.map((w) => [w.code, w.count]));

test('a small backup reads into the model in rm units', () => {
  const b = aSmallRmBackup();
  const { model, report } = read(b);
  assert.equal(report.version, '2.3.6');
  assert.equal(report.dbVersion, '1.0.2');
  assert.deepEqual(report.counts, {
    clubs: 1,
    users: 1,
    seasons: 1,
    members: 3,
    events: 1,
    participants: 3,
    runs: 4,
    times: 1,
  });
  assert.deepEqual(codes(report), { event_user: 1 });

  const [event] = model.events;
  assert.equal(event.date, '2015-07-01');
  assert.equal(event.conePenalty, 2);
  assert.deepEqual(
    event.runGroups.map((g) => g.name),
    ['Red', 'Blue'],
  );
  const season = model.seasons[0];
  assert.equal(season.year, 2015);
  assert.deepEqual(
    season.classes.map((c) => [c.name, c.index, c.isLadies, c.include]),
    [
      ['SS', 0.857, false, true],
      ['SSL', 0.857, true, true],
      ['STR', 0.838, false, true],
      ['FUN', 1, false, false],
    ],
  );
  assert.equal(season.classPoints[0].points, 10);

  const run = model.runs.find((r) => r.cones === 1);
  assert.ok(run);
  assert.equal(run.rawTime, 49.25);
  assert.deepEqual(run.coneHits, [{ station: 3, cones: 1 }]);
  assert.equal(run.finishedAt, Date.UTC(2015, 6, 11, 16));
  assert.equal(model.runs.filter((r) => r.isDnf).length, 1);

  const p = model.participants[0];
  assert.equal(p.firstName, 'Driver');
  assert.equal(p.axClass.name, 'SS');
  assert.equal(p.runGroup, 'Red');
  assert.equal(p.memberId, model.members[0].id);
  assert.equal(model.times[0].runId, model.runs[0].id);
  assert.equal(model.members[0].email, 'driver1@example.test');
  assert.equal(model.members[0].cars[0].year, 2006);
});

test('secrets in the backup never reach the model', () => {
  const b = aSmallRmBackup();
  const text = JSON.stringify(read(b).model);
  for (const secret of ['guest-secret', 'pin-secret', 'encrypted-secret']) {
    assert.ok(!text.includes(secret), secret);
  }
});

test('orphans are skipped with a warning; a participant without a member keeps its results', () => {
  const b = aSmallRmBackup();
  const club = b.docs.clubs[0];
  const event = b.docs.events[0];
  const gone = b.event(club);
  b.docs.events.pop(); // the event no longer exists, but its entries and times do
  b.participant(gone, b.docs.members[0]);
  b.time(gone);
  b.run({ ...b.docs.participants[0], _id: 'ffffffffffffffffffffffff' });
  const lost = b.participant(event, { ...b.docs.members[0], _id: 'eeeeeeeeeeeeeeeeeeeeeeee' });
  b.run(lost);

  const { model, report } = read(b);
  assert.deepEqual(codes(report), {
    missing_events: 1,
    event_user: 1,
    orphan_participant: 1,
    orphan_time: 1,
    orphan_run: 1,
    missing_member: 1,
  });
  const kept = model.participants.find((p) => p.id === lost._id);
  assert.ok(kept);
  assert.equal(kept.memberId, null);
  assert.equal(model.runs.filter((r) => r.participantId === lost._id).length, 1);
});

test('a cut-off events.json says first that events are missing, and how many', () => {
  const b = aSmallRmBackup();
  const [club] = b.docs.clubs;
  for (let i = 0; i < 2; i++) {
    const event = b.event(club);
    b.participant(event, b.docs.members[0]);
    b.participant(event, b.docs.members[1]);
  }
  const files = rmBackupFiles(b.docs);
  const lines = files['events.json'].split('\n');
  files['events.json'] = `${lines[0]}\n${lines[1].slice(0, 200)}`;
  // Bad records in another file don't hide which file lost the events.
  const members = JSON.parse(files['members.json']);
  files['members.json'] = JSON.stringify([null, null, null, null, null, ...members]);
  const result = readRmBackup(files);
  assert.ok(result.ok);
  const [first] = result.report.warnings;
  assert.deepEqual([first.code, first.count], ['missing_events', 2]);
  assert.match(first.message, /events\.json in this backup is damaged or cut short/);
});

test('an event skipped for its date is not also called missing', () => {
  const b = aSmallRmBackup();
  b.participant(b.event(b.docs.clubs[0], { date: 'soon', dateInt: 0 }), b.docs.members[0]);
  const { report } = read(b);
  assert.equal(codes(report).bad_date, 1);
  assert.equal(codes(report).missing_events, undefined);
});

test('older documents: member id in driver.id, full name only, club by name, no season', () => {
  const b = rmBackupBuilder();
  b.docs.versions = { version: '2.1.0', dbVersion: '1.0.0' };
  const club = b.club();
  const m = b.member(club, { club: { name: club.name } });
  const event = b.event(club, { club: { name: club.name }, season: 2014, date: '04-27-2014' });
  const p = b.participant(event, m, { memberId: undefined });
  p.driver.firstName = '';
  p.driver.lastName = '';
  p.driver.name = 'Mary Ann Sample';
  delete p.memberId;

  const { model, report } = read(b);
  assert.deepEqual(codes(report), { old_db_version: 1, no_season_settings: 1 });
  assert.equal(model.members[0].clubId, club._id);
  assert.equal(model.events[0].clubId, club._id);
  assert.equal(model.events[0].date, '2014-04-27');
  assert.equal(model.participants[0].memberId, m._id);
  assert.deepEqual(
    [model.participants[0].firstName, model.participants[0].lastName],
    ['Mary Ann', 'Sample'],
  );
});

test('bad lines, duplicates, unknown fields and bad dates are reported, not fatal', () => {
  const b = aSmallRmBackup();
  const club = b.docs.clubs[0];
  b.event(club, { date: 'next Saturday', dateInt: 0 });
  b.docs.members.push({ ...b.docs.members[0] });
  b.docs.runs[0].lapCounter = 3;
  const files = rmBackupFiles(b.docs);
  files['runs.json'] += '{not json\n';
  const result = readRmBackup(files);
  assert.ok(result.ok);
  const c = codes(result.report);
  assert.equal(c.bad_line, 1);
  assert.equal(c.duplicate_id, 1);
  assert.equal(c.unknown_field, 1);
  assert.equal(c.bad_date, 1);
  assert.equal(c.same_name_members, undefined);
  const unknown = result.report.warnings.find((w) => w.code === 'unknown_field');
  assert.deepEqual(unknown?.examples, ['runs.lapCounter']);
  assert.equal(
    result.report.warnings.find((w) => w.code === 'bad_line')?.examples[0],
    'runs.json:5',
  );
});

test('members sharing a name are pointed out for merging', () => {
  const b = aSmallRmBackup();
  b.member(b.docs.clubs[0], { lastName: 'Number1' });
  const { report } = read(b);
  const w = report.warnings.find((x) => x.code === 'same_name_members');
  assert.deepEqual(w && [w.count, w.examples], [1, ['driver number1']]);
});

test('a run filed under another event, or reusing a run number, is skipped', () => {
  const b = aSmallRmBackup();
  const other = b.event(b.docs.clubs[0]);
  b.run(b.docs.participants[0], { eventId: other._id });
  b.run(b.docs.participants[1], { runNumber: 1 });
  const { report } = read(b);
  assert.equal(codes(report).run_wrong_event, 1);
  assert.equal(codes(report).bad_run_number, 1);
});

test('missing files or a broken file refuse the backup with a reason', () => {
  const files = rmBackupFiles(aSmallRmBackup().docs);
  const noRuns = { ...files, 'runs.json': undefined };
  assert.deepEqual(readRmBackup(noRuns), {
    ok: false,
    problem: 'This is not an RM 2.x backup: runs.json is missing.',
  });
  assert.deepEqual(readRmBackup({ ...files, 'members.json': '[{"_id": ' }), {
    ok: false,
    problem: 'members.json is not valid JSON.',
  });
  assert.deepEqual(readRmBackup({ ...files, 'clubs.json': '[]' }), {
    ok: false,
    problem: 'The backup has no club in clubs.json.',
  });
  // users.json and times.json are optional
  const result = readRmBackup({ ...files, 'users.json': undefined, 'times.json': undefined });
  assert.ok(result.ok);
});

test('rm event dates: month first with / or -, ISO, then dateInt', () => {
  const cases = [
    ['7/11/2015', 0, '2015-07-11'],
    ['7-11-2015', 0, '2015-07-11'],
    ['07-04-2015', 0, '2015-07-04'],
    ['2014-04-12T00:09:39.897Z', 0, '2014-04-12'],
    ['2015-02-22', 0, '2015-02-22'],
    ['', 20150322, '2015-03-22'],
    ['13/40/2015', 20150101, '2015-01-01'],
    ['2/30/2015', 0, null],
    ['soon', 0, null],
  ];
  for (const [date, dateInt, expected] of cases) {
    assert.equal(parseRmDate(date, dateInt), expected, String(date));
  }
});

test('non-object records in an array file are counted, not silently dropped', () => {
  const files = rmBackupFiles(aSmallRmBackup().docs);
  const members = JSON.parse(String(files['members.json']));
  files['members.json'] = JSON.stringify([null, 42, [], ...members]);
  const result = readRmBackup(files);
  assert.ok(result.ok);
  assert.equal(result.report.counts.members, 3);
  const w = result.report.warnings.find((x) => x.code === 'bad_line');
  assert.deepEqual(w && [w.count, w.examples], [
    3,
    ['members.json[0]', 'members.json[1]', 'members.json[2]'],
  ]);
});

test('a damaged optional file is left out with a warning; the rest still reads', () => {
  const files = rmBackupFiles(aSmallRmBackup().docs);
  const result = readRmBackup({ ...files, 'users.json': '[{"_id": ', 'times.json': '[1, 2' });
  assert.ok(result.ok);
  assert.equal(result.report.counts.users, 0);
  assert.equal(result.report.counts.times, 0);
  assert.equal(result.report.counts.runs, 4);
  const w = result.report.warnings.find((x) => x.code === 'damaged_file');
  assert.deepEqual(w?.examples, ['users.json', 'times.json']);
});

test('PAX class definitions are kept on the season', () => {
  const b = aSmallRmBackup();
  b.docs.seasons[0].paxClasses = [
    { name: 'Street', description: 'Street tires', category: 'S', isLadies: false, isStock: true },
    'Prepared',
  ];
  const { model } = read(b);
  assert.deepEqual(model.seasons[0].paxClasses, [
    { name: 'Street', description: 'Street tires', category: 'S', isLadies: false, isStock: true },
    { name: 'Prepared', description: '', category: '', isLadies: false, isStock: false },
  ]);
});

test("links across clubs or events are cut: another club's member, another event's run", () => {
  const b = aSmallRmBackup();
  const other = b.club({ name: 'Other Club', shortName: 'OC' });
  const stranger = b.member(other);
  const event = b.docs.events[0];
  const p = b.participant(event, stranger);
  const otherEvent = b.event(other);
  const otherDriver = b.participant(otherEvent, b.member(other));
  const otherRun = b.run(otherDriver);
  b.time(event, { runId: otherRun._id });

  const { model, report } = read(b);
  assert.equal(model.participants.find((x) => x.id === p._id)?.memberId, null);
  assert.equal(codes(report).member_other_club, 1);
  assert.equal(codes(report).time_other_event, 1);
  assert.equal(model.times.filter((t) => t.runId === otherRun._id).length, 0);
});
