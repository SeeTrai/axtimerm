// SPDX-License-Identifier: AGPL-3.0-only

// MotorsportReg's REST API (phase-11 P11.1), with Node's own fetch. MSR prefers OAuth for apps
// it has approved; until AXti.me has an approved key, each club signs in with its own MSR admin
// login (basic auth) and organization id, as RM 2 did (conversion/phase-11-motorsportreg.md).
// Answers are JSON (`application/vnd.pukkasoft+json`) under a `response` key. This file only
// fetches; normalize.js turns the answers into RM's shapes.

/** How long one request may take. MSR's event lists can be slow; rm waited 30 s. */
const REQUEST_TIMEOUT_MS = 30_000;

/** A failed MSR request, with words a registrar can act on. */
export class MsrError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, offline?: boolean }} [details]
   */
  constructor(message, { status, offline = false } = {}) {
    super(message);
    this.name = 'MsrError';
    this.status = status ?? null;
    this.offline = offline;
  }
}

/** @param {number} status */
function messageFor(status) {
  if (status === 401) return 'MotorsportReg did not accept the username or password.';
  if (status === 403) {
    return 'That MotorsportReg login has no access to the organization. Check the organization id and that the login is an admin there.';
  }
  if (status === 404) return 'MotorsportReg does not know that organization or event.';
  if (status === 429) return 'MotorsportReg asked RM to slow down. Try again in a minute.';
  if (status >= 500) return `MotorsportReg had a problem (${status}). Try again later.`;
  return `MotorsportReg refused the request (${status}).`;
}

/**
 * @typedef {object} MsrLoginDetails
 * @property {string} username
 * @property {string} password
 * @property {string} organizationId
 */

/**
 * @param {object} options
 * @param {string} options.baseUrl Usually https://api.motorsportreg.com/rest.
 * @param {typeof fetch} [options.fetch]
 * @param {number} [options.timeoutMs]
 */
export function msrClient({
  baseUrl,
  fetch: doFetch = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  const base = baseUrl.replace(/\/+$/, '');

  /**
   * @param {string} path Under the base, without `.json`.
   * @param {MsrLoginDetails} login
   * @param {Record<string, string>} [query]
   * @returns {Promise<any>} The answer's `response` object.
   */
  async function get(path, login, query = {}) {
    const url = new URL(`${base}${path}.json`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const basic = Buffer.from(`${login.username}:${login.password}`, 'utf8').toString('base64');
    /** @type {Response} */
    let res;
    try {
      res = await doFetch(url, {
        headers: {
          accept: 'application/vnd.pukkasoft+json',
          authorization: `Basic ${basic}`,
          'x-organization-id': login.organizationId,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new MsrError(
        'MotorsportReg could not be reached. Check that this computer is online.',
        { offline: true },
      );
    }
    if (!res.ok) {
      // Read the short error body to the end rather than cancelling it: cancelling tears down the
      // keep-alive connection while the pool may still hand it to the next request, which then
      // fails as "could not be reached" (seen on Windows CI, PR 113).
      await res.arrayBuffer().catch(() => {});
      throw new MsrError(messageFor(res.status), { status: res.status });
    }
    /** @type {any} */
    let body;
    try {
      body = await res.json();
    } catch {
      throw new MsrError('The answer from MotorsportReg was cut off or unreadable.', {
        status: res.status,
      });
    }
    if (!body || typeof body !== 'object' || !body.response || typeof body.response !== 'object') {
      throw new MsrError('MotorsportReg answered in a form RM does not know.', {
        status: res.status,
      });
    }
    return body.response;
  }

  /** @param {string} id */
  const segment = (id) => encodeURIComponent(id);

  return {
    /**
     * The organization's calendar.
     * @param {MsrLoginDetails} login
     * @returns {Promise<unknown[]>}
     */
    async events(login) {
      const response = await get(`/calendars/organization/${segment(login.organizationId)}`, login);
      return Array.isArray(response.events) ? response.events : [];
    },

    /**
     * An event's entries: each registration's driver, car, number and class.
     * @param {MsrLoginDetails} login
     * @param {string} eventId
     * @returns {Promise<unknown[]>}
     */
    async assignments(login, eventId) {
      const response = await get(`/events/${segment(eventId)}/assignments`, login);
      return Array.isArray(response.assignments) ? response.assignments : [];
    },

    /**
     * An event's attendees: one per person, with the registration status (rm left out the
     * `Deleted` ones) and payment.
     * @param {MsrLoginDetails} login
     * @param {string} eventId
     * @returns {Promise<unknown[]>}
     */
    async attendees(login, eventId) {
      const response = await get(`/events/${segment(eventId)}/attendees`, login);
      return Array.isArray(response.attendees) ? response.attendees : [];
    },

    /**
     * The organization's members.
     * @param {MsrLoginDetails} login
     * @returns {Promise<unknown[]>}
     */
    async members(login) {
      const response = await get('/members', login);
      return Array.isArray(response.members) ? response.members : [];
    },
  };
}

/** @typedef {ReturnType<typeof msrClient>} MsrClient */
