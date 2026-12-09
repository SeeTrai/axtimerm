// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * @type {(password: string, salt: Buffer, keylen: number, options: import('node:crypto').ScryptOptions) => Promise<Buffer>}
 */
const scrypt = /** @type {any} */ (promisify(scryptCallback));

/** Current parameters. Raising them makes old hashes report `needsRehash`, which login acts on. */
export const SCRYPT_PARAMS = Object.freeze({
  N: 2 ** 15,
  r: 8,
  p: 1,
  keyLength: 64,
  saltLength: 16,
});

/** Memory scrypt needs is 128 * N * r bytes (32 MB here); allow headroom. */
const maxmem = (/** @type {number} */ N, /** @type {number} */ r) => 256 * N * r;

/**
 * Hash a password for storage: `scrypt$N$r$p$<salt b64>$<hash b64>`.
 * @param {string} password
 * @param {Partial<{ N: number, r: number, p: number, keyLength: number, saltLength: number }>} [params]
 *   For tests and tuning only.
 * @returns {Promise<string>}
 */
export async function hashPassword(password, params = {}) {
  const { N, r, p, keyLength, saltLength } = { ...SCRYPT_PARAMS, ...params };
  const salt = randomBytes(saltLength);
  const hash = await scrypt(password.normalize('NFKC'), salt, keyLength, {
    N,
    r,
    p,
    maxmem: maxmem(N, r),
  });
  return ['scrypt', N, r, p, salt.toString('base64'), hash.toString('base64')].join('$');
}

/**
 * Check a password against a stored hash in constant time. A malformed or missing hash never
 * matches.
 * @param {string} password
 * @param {string | null | undefined} stored
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const { N, r, p, salt, hash } = parsed;
  let actual;
  try {
    actual = await scrypt(password.normalize('NFKC'), salt, hash.length, {
      N,
      r,
      p,
      maxmem: maxmem(N, r),
    });
  } catch {
    // Any other parameter combination scrypt refuses is a malformed hash, not a server error.
    return false;
  }
  return timingSafeEqual(actual, hash);
}

/**
 * True when a stored hash uses weaker parameters than `SCRYPT_PARAMS`.
 * @param {string | null | undefined} stored
 * @returns {boolean}
 */
export function needsRehash(stored) {
  const parsed = parseHash(stored);
  if (!parsed) return true;
  return (
    parsed.N < SCRYPT_PARAMS.N ||
    parsed.r < SCRYPT_PARAMS.r ||
    parsed.p < SCRYPT_PARAMS.p ||
    parsed.hash.length < SCRYPT_PARAMS.keyLength
  );
}

/** @param {string | null | undefined} stored */
function parseHash(stored) {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return null;
  // Refuse absurd costs from a tampered row instead of hanging the server.
  if (N > 2 ** 20 || r > 32 || p > 16) return null;
  // scrypt needs N to be a power of two greater than 1.
  if (N < 2 || (N & (N - 1)) !== 0) return null;
  const salt = Buffer.from(parts[4], 'base64');
  const hash = Buffer.from(parts[5], 'base64');
  if (salt.length === 0 || hash.length === 0) return null;
  return { N, r, p, salt, hash };
}

// No 0/O, 1/l/I: temporary passwords are read off a screen and typed on a phone.
const TEMP_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * A random temporary password like `k7pm-x3qa-9hzt` (about 59 bits), for admin resets. The user
 * must replace it at the next login.
 * @returns {string}
 */
export function generateTemporaryPassword() {
  const groups = [];
  for (let g = 0; g < 3; g++) {
    let group = '';
    for (let i = 0; i < 4; i++) group += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
    groups.push(group);
  }
  return groups.join('-');
}
