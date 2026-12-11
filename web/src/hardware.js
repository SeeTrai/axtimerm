// SPDX-License-Identifier: AGPL-3.0-only

// Pure helpers for the Hardware page (phase 5, P5.5).

/**
 * @typedef {'jacircuits-chrono' | 'jacircuits-normal' | 'tlink-direct'} Device
 * @typedef {'' | 'ra6x80'} Display
 * @typedef {{ enabled: boolean, port: string, interface: Device | '', recordRaw: boolean, display: Display }} HardwareSettings
 * @typedef {'disabled' | 'stopped' | 'connecting' | 'connected' | 'reconnecting' | 'replaying' | 'error'} HardwareState
 * @typedef {{ at: number, level: 'info' | 'warn' | 'error', text: string }} LogLine
 * @typedef {object} HardwareStatus
 * @property {HardwareSettings} settings
 * @property {HardwareState} state
 * @property {string | null} error
 * @property {Record<string, number> | null} battery
 * @property {number} onCourse
 * @property {{ name: string, speed: 1 | 5 | 'instant' } | null} replay
 * @property {LogLine[]} log
 * @property {boolean} [garbled] the timer's data can't be read (wrong interface, speed or cable)
 */

export const INTERFACE_OPTIONS = [
  { value: '', label: 'Choose an interface' },
  { value: 'jacircuits-chrono', label: 'JaCircuits Chrono (start, splits, finish)' },
  { value: 'jacircuits-normal', label: 'JaCircuits Normal (finished times only)' },
  { value: 'tlink-direct', label: 'RA TLink, direct to Z' },
];

/** Scoreboards that show each finish time; rm's settings named the RA6X80 this way. */
export const DISPLAY_OPTIONS = [
  { value: '', label: 'None' },
  { value: 'ra6x80', label: 'Race America RA6X80 (through an AC4 or TLink Direct)' },
];

export const SPEED_OPTIONS = [
  { value: '1', label: 'Real speed' },
  { value: '5', label: '5× faster' },
  { value: 'instant', label: 'All at once' },
];

/** @param {string} value @returns {1 | 5 | 'instant'} */
export const speedOf = (value) => (value === 'instant' ? 'instant' : value === '5' ? 5 : 1);

/** @type {Record<HardwareState, { label: string, tone: 'ok' | 'warn' | 'bad' | 'muted' }>} */
const STATES = {
  disabled: { label: 'Off', tone: 'muted' },
  stopped: { label: 'Disconnected', tone: 'muted' },
  connecting: { label: 'Connecting…', tone: 'warn' },
  connected: { label: 'Connected', tone: 'ok' },
  reconnecting: { label: 'Reconnecting…', tone: 'bad' },
  replaying: { label: 'Replaying', tone: 'warn' },
  error: { label: 'Needs setup', tone: 'bad' },
};

/** @param {HardwareState} state */
export const stateLabel = (state) => STATES[state] ?? { label: state, tone: 'muted' };

/**
 * Port choices: the detected ports, plus the saved one if it isn't plugged in right now (so the
 * form never silently changes it).
 * @param {{ path: string, manufacturer?: string }[]} ports
 * @param {string} saved
 */
export function portOptions(ports, saved) {
  const options = ports.map((p) => ({
    value: p.path,
    label: p.manufacturer ? `${p.path} (${p.manufacturer})` : p.path,
  }));
  if (saved && !ports.some((p) => p.path === saved)) {
    options.unshift({ value: saved, label: `${saved} (not found now)` });
  }
  return [{ value: '', label: ports.length ? 'Choose a port' : 'No ports found' }, ...options];
}

/** TLink sensors in display order, with a reading people understand (0–9 bars). */
export const BATTERY_SENSORS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'Z'];

/**
 * Battery rows for the sensors that report (0 means not present).
 * @param {Record<string, number> | null} levels
 */
export function batteryRows(levels) {
  if (!levels) return [];
  return BATTERY_SENSORS.filter((s) => (levels[s] ?? 0) > 0).map((sensor) => ({
    sensor,
    level: levels[sensor],
    low: levels[sensor] <= 3,
  }));
}

/**
 * The small timer badge on the Time Keeper (P5.5): the state, unreadable data first, and the
 * weakest TLink battery when one is low, so the console shows it without opening the Hardware page
 * (feature parity TK-14). Null when hardware is off.
 * @param {HardwareStatus} status
 * @returns {{ label: string, tone: 'ok' | 'warn' | 'bad' | 'muted' } | null}
 */
export function timerBadge(status) {
  if (status.state === 'disabled') return null;
  if (status.garbled) return { label: 'unreadable data', tone: 'bad' };
  const state = stateLabel(status.state);
  const low = batteryRows(status.battery).filter((r) => r.low);
  if (low.length === 0) return state;
  const weakest = low.reduce((a, b) => (b.level < a.level ? b : a));
  return {
    label: `${state.label}, battery ${weakest.sensor} low (${weakest.level})`,
    tone: state.tone === 'bad' ? 'bad' : 'warn',
  };
}

/** @param {number} at @param {number} [now] */
export function logTime(at, now = Date.now()) {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return new Date(now).toDateString() === d.toDateString()
    ? time
    : `${d.toLocaleDateString()} ${time}`;
}

/** @param {number} bytes */
export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** @param {string} value */
export const interfaceLabel = (value) =>
  INTERFACE_OPTIONS.find((o) => o.value === value && value !== '')?.label ?? '';

/**
 * What the state means for the person at the timing table, in one sentence (UI redesign step 20).
 * @param {HardwareStatus} status
 * @param {{ name: string } | null} live the live event, if any
 */
export function stateHelp(status, live) {
  switch (status.state) {
    case 'disabled':
      return 'Timing hardware is off. Times come only from the Manual Timer and the Time Keeper.';
    case 'stopped':
      return 'The timer is disconnected. Press Reconnect to open its port again.';
    case 'connecting':
      return 'Opening the timer’s port…';
    case 'connected':
      return live
        ? `Times from the timer go to ${live.name}.`
        : 'The timer is connected, but no event is live, so its times are not recorded.';
    case 'reconnecting':
      return 'The timer can’t be reached. AXti.me keeps trying by itself: check the cable and the port.';
    case 'replaying':
      return 'A recording is playing into the live event as if the timer sent it.';
    case 'error':
      return 'The timer needs setting up: choose its interface and port under Connection.';
    default:
      return '';
  }
}

/**
 * The steps to get a timer going, each ticked when done, shown until the timer is connected.
 * @param {HardwareStatus} status
 * @param {{ name: string } | null} live
 * @returns {{ key: string, label: string, done: boolean, detail: string }[]}
 */
export function setupSteps(status, live) {
  const { settings } = status;
  return [
    {
      key: 'live',
      label: 'Make the event live',
      done: Boolean(live),
      detail: live ? live.name : 'Times only go to the live event: Go live on the event’s page.',
    },
    {
      key: 'interface',
      label: 'Choose the timer’s interface',
      done: Boolean(settings.interface),
      detail: interfaceLabel(settings.interface) || 'Which kind of timer it is.',
    },
    {
      key: 'port',
      label: 'Choose the serial port',
      done: Boolean(settings.port),
      detail: settings.port || 'Plug in the timer’s USB cable, then Refresh ports.',
    },
    {
      key: 'connect',
      label: 'Switch on Use timing hardware and press Save and connect',
      done: status.state === 'connected' || status.state === 'replaying',
      detail: settings.enabled ? stateLabel(status.state).label : 'Not switched on yet',
    },
  ];
}
