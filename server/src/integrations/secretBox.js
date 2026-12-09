// SPDX-License-Identifier: AGPL-3.0-only

// Reversible encryption for the few secrets RM has to send on to another service (phase-11
// P11.1: a club's MotorsportReg password). Everything else (user passwords, PINs) is hashed and
// never needs this. AES-256-GCM with a key kept beside the database in `secret.key`, made on first
// use and readable only by the account RM runs as. The key is not in backups, so a backup
// restored on another computer can't read the secrets: the club enters the password again there.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The key file's name in the data folder. */
export const SECRET_KEY_FILE = 'secret.key';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * The data folder's key, made the first time it's needed.
 * @param {string} dataDir
 * @returns {Buffer} 32 bytes.
 */
export function loadSecretKey(dataDir) {
  const file = path.join(dataDir, SECRET_KEY_FILE);
  if (!existsSync(file)) {
    // `wx`: if two processes race, the second one fails here instead of overwriting the first's
    // key, and reads the file below.
    try {
      writeFileSync(file, `${randomBytes(32).toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'EEXIST') throw err;
    }
    // The mode above is filtered by the umask; make sure only this account can read it. (Windows
    // ignores this: the data folder is already in the user's own or the service's folder.)
    try {
      chmodSync(file, 0o600);
    } catch {
      // Not every file system supports modes.
    }
  }
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  if (key.length !== 32) {
    throw new Error(`${file} is not a key RM made. Move it away and RM makes a new one.`);
  }
  return key;
}

/** The key couldn't be read or made (a damaged `secret.key`, a read-only data folder). */
export class SecretKeyError extends Error {
  name = 'SecretKeyError';
}

/**
 * Seal and open short secrets with one key. Given a function, the key is only loaded on first
 * use, so a problem with `secret.key` only affects the features that need it (never startup),
 * and every use says what's wrong (`SecretKeyError`) until it is fixed. A damaged key file is
 * never replaced here: it may still protect saved secrets.
 * @param {Buffer | (() => Buffer)} keyOrLoader 32 bytes, or a function that loads them.
 */
export function secretBox(keyOrLoader) {
  /** @type {Buffer | null} */
  let loaded = typeof keyOrLoader === 'function' ? null : keyOrLoader;
  if (loaded && loaded.length !== 32) throw new TypeError('secretBox needs a 32-byte key');
  const keyOf = () => {
    if (loaded) return loaded;
    try {
      loaded = /** @type {() => Buffer} */ (keyOrLoader)();
    } catch (err) {
      throw new SecretKeyError(
        `RM can't read its key for saved passwords: ${err instanceof Error ? err.message : err}`,
      );
    }
    return loaded;
  };
  return {
    /**
     * @param {string} text
     * @returns {string} `v1:` and the IV, tag and ciphertext in base64.
     */
    seal(text) {
      const key = keyOf();
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      const sealed = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
      return `${VERSION}:${sealed}`;
    },

    /**
     * @param {string} sealed
     * @returns {string | null} The text, or null when this key didn't seal it (another computer's
     *   data folder) or it was changed. Throws `SecretKeyError` when the key can't be loaded.
     */
    open(sealed) {
      const key = keyOf();
      const [version, data] = sealed.split(':');
      if (version !== VERSION || !data) return null;
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length < IV_BYTES + TAG_BYTES) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES));
        decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        const body = bytes.subarray(IV_BYTES + TAG_BYTES);
        return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

/** @typedef {ReturnType<typeof secretBox>} SecretBox */
