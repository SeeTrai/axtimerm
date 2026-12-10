// SPDX-License-Identifier: AGPL-3.0-only
import { rmSync } from 'node:fs';

/** Delete the throwaway folders created in playwright.config.js. */
export default function globalTeardown() {
  const dir = process.env.AXTIME_E2E_DATA_DIR;
  if (dir) rmSync(dir, { recursive: true, force: true });
  const usb = process.env.AXTIME_E2E_USB_ROOT;
  if (usb) rmSync(usb, { recursive: true, force: true });
}
