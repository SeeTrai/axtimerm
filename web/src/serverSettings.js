// SPDX-License-Identifier: AGPL-3.0-only

// Text for the Server settings page.

/**
 * The computer, in words: "Raspberry Pi or Linux (ARM64)", "Mac (Apple silicon)", "Windows (x64)".
 * @param {{ platform: string, arch: string }} install
 */
export function computerText({ platform, arch }) {
  if (platform === 'darwin') return `Mac (${arch === 'arm64' ? 'Apple silicon' : 'Intel'})`;
  if (platform === 'win32') return `Windows (${arch})`;
  if (platform === 'linux') {
    return arch === 'arm64' ? 'Raspberry Pi or Linux (ARM64)' : `Linux (${arch})`;
  }
  return `${platform} (${arch})`;
}

/**
 * How AXti.me runs on it.
 * @param {{ packaged: boolean, service: boolean }} install
 */
export function runsText({ packaged, service }) {
  if (!packaged) return 'From a source checkout (npm start)';
  return service ? 'Installed as a service: starts with the computer' : 'Started by hand';
}

/** @param {number} bytes */
export function megabytes(bytes) {
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * How far a download is, 0–100.
 * @param {{ received: number, total: number }} download
 */
export function percent({ received, total }) {
  return total > 0 ? Math.min(100, Math.floor((received * 100) / total)) : 0;
}

/** Pre-releases are offered by default when this copy is one itself (`3.0.0-alpha.2`). @param {string} version */
export function isPrerelease(version) {
  return version.includes('-');
}
