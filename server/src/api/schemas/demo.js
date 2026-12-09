// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { DEMO_TIMER_SPEEDS } from '../../services/demoTimer.js';

/** Adding the demo: the browser's own date, so "today" is the person's today. */
export const AddDemoSchema = v.strictObject({
  today: v.optional(v.pipe(v.string('Must be a date'), v.isoDate('Use YYYY-MM-DD'))),
});

/** Start, stop or speed up the demo timer. */
export const DemoTimerSchema = v.strictObject({
  running: v.boolean('Must be true or false'),
  speed: v.optional(
    v.picklist(DEMO_TIMER_SPEEDS, `Speed must be one of ${DEMO_TIMER_SPEEDS.join(', ')}`),
  ),
});
