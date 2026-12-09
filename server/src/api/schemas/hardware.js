// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { DEVICES } from '../../hardware/framing.js';

// Bodies for the hardware API (phase 5, P5.5).

export const HardwareSettingsSchema = v.strictObject({
  enabled: v.boolean('Choose on or off'),
  port: v.pipe(v.string('Choose a port'), v.trim(), v.maxLength(200, 'That port name is too long')),
  interface: v.picklist(
    ['', ...DEVICES],
    'Choose JaCircuits Chrono, JaCircuits Normal or TLink Direct',
  ),
  recordRaw: v.boolean('Choose on or off'),
});

/** Recordings and captures are plain file names in the captures folder, never paths. */
export const CAPTURE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.axtcap$/;

export const ReplaySchema = v.strictObject({
  file: v.pipe(
    v.string('Choose a capture'),
    v.regex(CAPTURE_NAME, 'Choose a capture from the list'),
  ),
  speed: v.picklist([1, 5, 'instant'], 'Choose 1x, 5x or instant'),
});
