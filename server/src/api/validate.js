// SPDX-License-Identifier: AGPL-3.0-only
import * as v from 'valibot';
import { HttpError } from './errors.js';

/**
 * Parse a request body with a valibot schema, or throw a 400 `validation` error whose `fields`
 * maps each bad field (dot path) to its first message.
 * @template {v.GenericSchema} S
 * @param {S} schema
 * @param {unknown} body
 * @returns {v.InferOutput<S>}
 */
export function parseBody(schema, body) {
  const result = v.safeParse(schema, body ?? {});
  if (result.success) return result.output;
  /** @type {Record<string, string>} */
  const fields = {};
  for (const issue of result.issues) {
    const key = v.getDotPath(issue) ?? '_';
    fields[key] ??= issue.message;
  }
  throw new HttpError('validation', 'Please check the highlighted fields', { fields });
}

/** The header file uploads send instead of a JSON content type. */
export const UPLOAD_HEADER = 'x-axtime-upload';

/**
 * Middleware that requires `Content-Type: application/json` on every write. Browsers can't send
 * that cross-site without a CORS preflight (which we never allow), so together with
 * SameSite=Lax cookies it blocks cross-site form posts (phase-01 "Sessions", CSRF). File uploads
 * send the raw file with an `X-AXTime-Upload: 1` header instead: a custom header needs the same
 * preflight, so it protects them the same way.
 * @type {import('express').RequestHandler}
 */
export function requireJsonWrites(req, _res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (req.headers[UPLOAD_HEADER] === '1') return next();
  if (
    !req.is('application/json') &&
    !(req.headers['content-type'] ?? '').startsWith('application/json')
  ) {
    next(new HttpError('validation', 'Requests that change data must send JSON', { status: 415 }));
    return;
  }
  next();
}
