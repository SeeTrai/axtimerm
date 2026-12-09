<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { PERMISSIONS, ROLES } from '../../../../server/src/auth/permissions.js';

// What each role is for, in plain words. The table below is generated from the same permission
// list the server enforces, so it can't drift from what people can actually do.
const ABOUT = [
  {
    role: 'club_admin',
    text: 'Runs the club in AXti.me: settings, users, seasons, classes and backups, plus everything the other roles can do.',
  },
  {
    role: 'event_admin',
    text: 'Runs events: creates them, manages members and registration, and can use every event-day screen. Can’t change club settings or users.',
  },
  {
    role: 'time_keeper',
    text: 'The person at the timing table. Can enter and correct times, mark DNFs, reruns and off-course runs, fix cone counts, manage the queue and publish results. Can also open the Car Queuer and Cone Counter screens.',
  },
  {
    role: 'car_queuer',
    text: 'Enters car numbers into the queue in the order they leave the grid, so the time keeper doesn’t have to.',
  },
  {
    role: 'cone_counter',
    text: 'Adds or removes cones for the car that just ran, on their own screen, instead of relaying them over the radio.',
  },
  {
    role: 'registrar',
    text: 'Registers drivers, edits member records and checks drivers and workers in.',
  },
  {
    role: 'tech_inspector',
    text: 'Marks cars as passed tech inspection.',
  },
  {
    role: 'worker_checkin',
    text: 'Checks drivers and workers in for their sessions and work assignments.',
  },
];

const LABELS = {
  'club.manage': 'Club settings, users, seasons, classes, backups',
  'members.manage': 'Members',
  'events.manage': 'Create, edit and go live with events',
  'registration.manage': 'Registration',
  'checkin.drivers': 'Driver check-in',
  'checkin.workers': 'Worker check-in',
  'tech.inspect': 'Tech inspection',
  'queue.manage': 'Car queue',
  'timing.manage': 'Times, swaps, resets, timing hardware',
  'cones.enter': 'Cone counts',
  'results.publish': 'Publish results and exports',
  'audit.view': 'Audit log',
};

/** @type {Record<string, string>} */
const roleNames = ROLES;
const roles = ABOUT.map((a) => a.role);
const rows = Object.entries(LABELS).map(([permission, label]) => ({
  label,
  has: /** @type {Record<string, readonly string[]>} */ (PERMISSIONS)[permission] ?? [],
}));
</script>

<template>
  <section class="stack roles-help">
    <h1>Roles explained</h1>
    <p class="intro">
      Event day goes better when the timing table isn’t one person doing everything at once. AXti.me
      splits the work into roles. Each role logs in to its own screen and can only do its own job,
      so a cone counter can’t change times and a car queuer can’t delete runs.
    </p>
    <p class="intro">
      Live results, the timer display and the announcer page need no login: anyone on the event
      Wi-Fi can open them.
    </p>

    <dl class="about">
      <div v-for="item in ABOUT" :key="item.role" class="card role">
        <dt>{{ roleNames[item.role] }}</dt>
        <dd>{{ item.text }}</dd>
      </div>
    </dl>

    <h2>Who can do what</h2>
    <div class="card table-scroll">
      <table class="matrix">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th v-for="role in roles" :key="role" scope="col">{{ roleNames[role] }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.label">
            <th scope="row">{{ row.label }}</th>
            <td v-for="role in roles" :key="role">
              <template v-if="row.has.includes(role)">
                <span aria-hidden="true">✓</span><span class="visually-hidden">Yes</span>
              </template>
              <span v-else class="visually-hidden">No</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
/* Each role as a card in a grid, and the matrix in a card with the task names pinned on the left
   while it scrolls sideways on a phone (UI redesign, step 12). */
.intro {
  max-width: 44rem;
}
.about {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
}
.role dt {
  font-weight: 700;
}
.role dd {
  margin: var(--space-1) 0 0;
  color: var(--color-text-muted);
}
.table-scroll {
  /* Positioned so the visually hidden "Yes/No" text is clipped with the table, not the page. */
  position: relative;
  overflow-x: auto;
  padding: 0;
}
.matrix {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-size-1);
}
.matrix th,
.matrix td {
  padding: var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
}
.matrix tbody tr:last-child > * {
  border-bottom: 0;
}
.matrix thead th {
  vertical-align: bottom;
  color: var(--color-text-muted);
}
.matrix td {
  text-align: center;
  color: var(--color-accent);
  font-weight: 700;
}
.matrix th:first-child {
  position: sticky;
  left: 0;
  z-index: 1;
  min-width: 9rem;
  background: var(--color-surface);
  text-align: left;
  box-shadow: inset calc(-1 * var(--border-width)) 0 0 var(--color-border-subtle);
}
.matrix tbody th {
  font-weight: 400;
}
</style>
