// SPDX-License-Identifier: AGPL-3.0-only

// How long password hashing takes on this machine (phase-01: keep login under 250 ms on a Pi).
//   node scripts/bench-scrypt.js
import { arch, platform } from 'node:os';
import { hashPassword, SCRYPT_PARAMS, verifyPassword } from '../server/src/auth/password.js';

const runs = 5;
const hash = await hashPassword('benchmark-password');
let total = 0;
for (let i = 0; i < runs; i++) {
  const start = performance.now();
  await verifyPassword('benchmark-password', hash);
  total += performance.now() - start;
}
console.log(`node ${process.version} on ${platform()} ${arch()}`);
console.log(
  `scrypt N=${SCRYPT_PARAMS.N} r=${SCRYPT_PARAMS.r} p=${SCRYPT_PARAMS.p}: ${(total / runs).toFixed(0)} ms per verify`,
);
