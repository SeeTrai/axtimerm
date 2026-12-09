// SPDX-License-Identifier: AGPL-3.0-only

// The end-to-end tests live in web/ (web/playwright.config.js). This lets `npx playwright test`
// and editor test runners work from the repository root too. Build the web app first
// (`npm run build`); `npm run test:e2e` builds and runs everything.
export { default } from './web/playwright.config.js';
