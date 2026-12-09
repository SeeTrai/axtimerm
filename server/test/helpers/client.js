// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A tiny API client for tests that keeps the session cookie like a browser would.
 * @param {string} baseUrl Server root, for example http://127.0.0.1:1234
 */
export function apiClient(baseUrl) {
  /** @type {string | null} */
  let cookie = null;

  /**
   * @param {string} method
   * @param {string} path Relative to /api/v1.
   * @param {unknown} [body]
   * @returns {Promise<{ status: number, body: any, headers: Headers }>}
   */
  async function request(method, path, body) {
    /** @type {Record<string, string>} */
    const headers = {};
    if (method !== 'GET') headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const res = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      cookie = pair.endsWith('=') ? null : pair;
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  }

  return {
    /** @param {string} path */
    get: (path) => request('GET', path),
    /** @param {string} path @param {unknown} [body] */
    post: (path, body) => request('POST', path, body ?? {}),
    /** @param {string} path @param {unknown} [body] */
    patch: (path, body) => request('PATCH', path, body ?? {}),
    /** @param {string} path @param {unknown} [body] */
    put: (path, body) => request('PUT', path, body ?? {}),
    /** @param {string} path @param {unknown} [body] */
    del: (path, body) => request('DELETE', path, body ?? {}),
    /** The current `axt_sid=...` pair, or null. */
    get cookie() {
      return cookie;
    },
  };
}
