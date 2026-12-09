// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { can } from '../auth/permissions.js';
import { DEMO_LOGINS, DEMO_PASSWORD, DEMO_PINS, localDate } from '../services/demo.js';
import { HttpError } from './errors.js';
import { AddDemoSchema, DemoTimerSchema } from './schemas/demo.js';
import { parseBody } from './validate.js';

/**
 * The demo club (services/demo.js) and its timer (services/demoTimer.js): what there is, adding
 * and removing it (the install owner only), and starting or stopping the demo timer (whoever
 * may time the demo club's event).
 *
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/demo.js').createDemoService>} deps.demo
 * @param {ReturnType<typeof import('../services/demoTimer.js').createDemoTimer>} deps.demoTimer
 * @param {() => number} [deps.clock]
 * @param {() => () => void} [deps.hold] Keeps a backup restore waiting until the returned
 *   function is called (backups.holdRequest).
 * @returns {import('express').Router}
 */
export function demoRouter({ demo, demoTimer, clock = Date.now, hold }) {
  const router = Router();

  /** @param {import('express').Request} req */
  const view = (req) => {
    const status = demo.status();
    const auth = authOf(req);
    // The logins and PINs are the same in every install (they're in the docs), but they are
    // only listed for the owner and the demo club's own admins, on the Demo page.
    const showLogins =
      status !== null &&
      (can(auth, 'clubs.create') || can(auth, 'events.manage', { clubId: status.clubId }));
    return {
      demo: status,
      adding: demo.adding,
      timer: demoTimer.status(),
      ...(showLogins
        ? {
            password: DEMO_PASSWORD,
            logins: DEMO_LOGINS.map(({ username, role, displayName }) => ({
              username,
              role,
              displayName,
            })),
            pins: Object.entries(DEMO_PINS).map(([role, pin]) => ({ role, pin })),
          }
        : {}),
    };
  };

  // Public: the demo banner on the demo club's pages and the Demo page need it.
  router.get('/demo', (req, res) => {
    res.json(view(req));
  });

  router.post('/demo', requirePermission('clubs.create'), async (req, res) => {
    const { today } = parseBody(AddDemoSchema, req.body ?? {});
    // Adding writes for several seconds between pauses. A restore must wait for all of it, not
    // just for this request, which ends early if the browser goes away.
    const release = hold?.();
    let done;
    try {
      done = await demo.add({ today: today ?? localDate(new Date(clock())) });
    } finally {
      release?.();
    }
    if (!done.ok) {
      throw new HttpError('conflict', done.message);
    }
    res.status(done.added ? 201 : 200).json({ message: done.message, ...view(req) });
  });

  router.delete('/demo', requirePermission('clubs.create'), (req, res) => {
    if (demo.adding) throw new HttpError('conflict', 'The demo club is still being added.');
    demoTimer.stop();
    const { removed } = demo.remove();
    if (!removed) throw new HttpError('not_found', 'There is no demo club.');
    res.json(view(req));
  });

  router.put(
    '/demo/timer',
    requirePermission('timing.manage', {
      resolve: () => {
        const status = demo.status();
        if (!status?.todayEventId) throw new HttpError('not_found', 'There is no demo event.');
        return { clubId: status.clubId, eventId: status.todayEventId };
      },
    }),
    (req, res) => {
      const { running, speed } = parseBody(DemoTimerSchema, req.body);
      const status = /** @type {import('../services/demo.js').DemoStatus} */ (demo.status());
      if (!running) {
        demoTimer.stop();
      } else {
        const started = demoTimer.start(/** @type {number} */ (status.todayEventId), {
          speed: speed ?? demoTimer.status().speed,
        });
        if (started.ok === false) throw new HttpError('conflict', started.message);
      }
      res.json(view(req));
    },
  );

  return router;
}
