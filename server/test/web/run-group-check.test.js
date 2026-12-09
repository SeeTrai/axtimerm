// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ignoreStorageKey,
  isOutOfGroup,
  parseGroupCheck,
  SWITCH_AFTER,
  suggestedSession,
  switchSuggestion,
} from '../../../web/src/runGroupCheck.js';

const RED = 1;
const BLUE = 2;
const GREEN = 3;

/**
 * Queue items in line order; the run id is the position + 100, the driver id the position + 1.
 * @param {(number | null)[]} groups
 * @returns {{ id: number, participantId: number, group: number | null }[]}
 */
const line = (groups) => groups.map((g, i) => ({ id: 100 + i, participantId: i + 1, group: g }));
/** @param {{ id: number, participantId: number, group: number | null }} q */
const groupOf = (q) => q.group;

test('isOutOfGroup needs both groups and a difference', () => {
  /** @type {[number | null | undefined, number | null | undefined, boolean][]} */
  const cases = [
    [BLUE, RED, true],
    [RED, RED, false],
    [null, RED, false],
    [BLUE, null, false],
    [undefined, undefined, false],
  ];
  for (const [group, current, expected] of cases) {
    assert.equal(isOutOfGroup(group, current), expected, `${group} vs ${current}`);
  }
});

test('switch is suggested after two cars in a row from the same other group (Chris)', () => {
  assert.equal(SWITCH_AFTER, 2);
  const cases = [
    { name: 'empty queue', groups: [], expected: null },
    { name: 'one out of group', groups: [RED, BLUE], expected: null },
    {
      name: 'two in a row',
      groups: [RED, BLUE, BLUE],
      expected: { groupId: BLUE, count: 2, runIds: [101, 102] },
    },
    {
      name: 'counts the whole run',
      groups: [BLUE, BLUE, BLUE],
      expected: { groupId: BLUE, count: 3, runIds: [100, 101, 102] },
    },
    { name: 'two different groups', groups: [RED, GREEN, BLUE], expected: null },
    { name: 'broken by a red car at the back', groups: [BLUE, BLUE, RED], expected: null },
    { name: 'own group', groups: [RED, RED], expected: null },
    { name: 'drivers without a group', groups: [null, null], expected: null },
    { name: 'one without a group breaks the run', groups: [BLUE, null], expected: null },
  ];
  for (const c of cases) {
    assert.deepEqual(switchSuggestion(line(c.groups), RED, groupOf), c.expected, c.name);
  }
});

test('nothing is suggested while no run group is on course', () => {
  assert.equal(switchSuggestion(line([BLUE, BLUE]), null, groupOf), null);
});

test('ignored drivers are left out of the run', () => {
  const queue = line([BLUE, RED, BLUE]);
  assert.equal(switchSuggestion(queue, RED, groupOf), null);
  // Driver 2 (the red car) ignored: the two blue cars are together at the back.
  assert.deepEqual(switchSuggestion(queue, RED, groupOf, { ignored: new Set([2]) }), {
    groupId: BLUE,
    count: 2,
    runIds: [100, 102],
  });
  // An ignored blue driver doesn't count toward a switch.
  assert.equal(
    switchSuggestion(line([RED, BLUE, BLUE]), RED, groupOf, { ignored: new Set([3]) }),
    null,
  );
});

test('"Not yet" hides the suggestion until a new car of that group joins the back', () => {
  const notYet = { groupId: BLUE, runIds: [101, 102, 103] };
  /**
   * A line built from [run id, group] pairs, with drivers numbered from the run id.
   * @param {[number, number][]} cars
   */
  const cars = (cars) => cars.map(([id, group]) => ({ id, participantId: id - 99, group }));
  assert.equal(switchSuggestion(line([RED, BLUE, BLUE, BLUE]), RED, groupOf, { notYet }), null);
  // Taking one of them out, or reordering them, doesn't bring it back (Copilot review).
  assert.equal(
    switchSuggestion(
      cars([
        [100, RED],
        [101, BLUE],
        [102, BLUE],
      ]),
      RED,
      groupOf,
      { notYet },
    ),
    null,
  );
  assert.equal(
    switchSuggestion(
      cars([
        [100, RED],
        [103, BLUE],
        [101, BLUE],
        [102, BLUE],
      ]),
      RED,
      groupOf,
      {
        notYet,
      },
    ),
    null,
  );
  // A Blue car queued since does.
  assert.deepEqual(
    switchSuggestion(line([RED, BLUE, BLUE, BLUE, BLUE]), RED, groupOf, { notYet }),
    { groupId: BLUE, count: 4, runIds: [101, 102, 103, 104] },
  );
  // Another group lining up is a new suggestion.
  assert.deepEqual(switchSuggestion(line([BLUE, BLUE, GREEN, GREEN]), RED, groupOf, { notYet }), {
    groupId: GREEN,
    count: 2,
    runIds: [102, 103],
  });
});

test('a different run length can be asked for', () => {
  assert.equal(switchSuggestion(line([RED, BLUE, BLUE]), RED, groupOf, { inARow: 3 }), null);
  assert.equal(switchSuggestion(line([BLUE]), RED, groupOf, { inARow: 0 }), null);
});

test('suggestedSession moves to the next session, but not past the last', () => {
  assert.equal(suggestedSession({ currentSession: 1, sessions: 3 }), 2);
  assert.equal(suggestedSession({ currentSession: 3, sessions: 3 }), 3);
  assert.equal(suggestedSession({ currentSession: 1, sessions: 1 }), 1);
});

test('parseGroupCheck reads what was saved and starts afresh on anything else', () => {
  const empty = { ignored: [], notYet: null };
  assert.deepEqual(parseGroupCheck(null), empty);
  assert.deepEqual(parseGroupCheck('not json'), empty);
  assert.deepEqual(parseGroupCheck('[]'), empty);
  assert.deepEqual(
    parseGroupCheck(
      JSON.stringify({ ignored: [4, 'x', 1.5, 7], notYet: { groupId: 2, runIds: [9, 'y', 10] } }),
    ),
    { ignored: [4, 7], notYet: { groupId: 2, runIds: [9, 10] } },
  );
  assert.deepEqual(parseGroupCheck(JSON.stringify({ notYet: { groupId: 'a' } })), empty);
  assert.deepEqual(
    parseGroupCheck(JSON.stringify({ notYet: { groupId: 2, lastRunId: 9 } })),
    empty,
  );
  assert.equal(ignoreStorageKey(8), 'axtime.timeKeeper.groupCheck.8');
});
