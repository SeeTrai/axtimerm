// SPDX-License-Identifier: AGPL-3.0-only
import {
  Cable,
  ClipboardCheck,
  ClipboardList,
  FlaskConical,
  House,
  ListOrdered,
  ListStart,
  Settings,
  Timer,
  TimerReset,
  TrafficCone,
  Trophy,
  UserCheck,
  UserCog,
  Users,
  Wrench,
} from '@lucide/vue';

// The club navigation, in one place. Later phases add their sections here (Members, Seasons,
// Events, and the event-day screens) with the permission each needs.

/**
 * @typedef {object} NavItem
 * @property {string} label
 * @property {string} to
 * @property {import('vue').Component} icon
 * @property {import('../../server/src/auth/permissions.js').Permission} [permission]
 */

/**
 * @param {{ id: number, shortName: string }} club
 * @param {(permission: import('../../server/src/auth/permissions.js').Permission, scope?: { clubId?: number }) => boolean} can
 * @returns {NavItem[]}
 */
export function clubNav(club, can) {
  const base = `/c/${club.shortName}`;
  /** @type {NavItem[]} */
  const items = [
    { label: 'Club home', to: base, icon: House },
    { label: 'Members', to: `${base}/admin/members`, icon: Users, permission: 'members.manage' },
    { label: 'Seasons', to: `${base}/admin/seasons`, icon: ListOrdered, permission: 'club.manage' },
    { label: 'Users', to: `${base}/admin/users`, icon: UserCog, permission: 'club.manage' },
    { label: 'Hardware', to: `${base}/admin/hardware`, icon: Cable, permission: 'timing.manage' },
    { label: 'Settings', to: `${base}/admin/settings`, icon: Settings, permission: 'club.manage' },
    // The install owner adds and removes the demo club from any club.
    { label: 'Demo club', to: '/demo', icon: FlaskConical, permission: 'clubs.create' },
  ];
  return items.filter((item) => !item.permission || can(item.permission, { clubId: club.id }));
}

/**
 * The race-day screens of one event, for the event bar on every console screen (UI redesign,
 * step 1): each volunteer sees the screens their login allows, so a cone counter with an event
 * PIN sees Cone Counter and Results, and the club admin sees them all.
 *
 * @param {{ id: number, shortName: string }} club
 * @param {number} eventId
 * @param {(permission: import('../../server/src/auth/permissions.js').Permission, scope?: { clubId?: number, eventId?: number }) => boolean} can
 * @returns {NavItem[]}
 */
export function eventNav(club, eventId, can) {
  const base = `/c/${club.shortName}/events/${eventId}`;
  /** @type {NavItem[]} */
  const items = [
    { label: 'Time Keeper', to: `${base}/time-keeper`, icon: Timer, permission: 'timing.manage' },
    { label: 'Cone Counter', to: `${base}/cones`, icon: TrafficCone, permission: 'cones.enter' },
    { label: 'Car Queuer', to: `${base}/queue`, icon: ListStart, permission: 'queue.manage' },
    {
      label: 'Manual Timer',
      to: `${base}/manual-timer`,
      icon: TimerReset,
      permission: 'timing.manage',
    },
    { label: 'Check-in', to: `${base}/check-in`, icon: UserCheck, permission: 'checkin.drivers' },
    {
      label: 'Workers',
      to: `${base}/workers`,
      icon: ClipboardCheck,
      permission: 'checkin.workers',
    },
    { label: 'Tech', to: `${base}/tech`, icon: Wrench, permission: 'tech.inspect' },
    {
      label: 'Registration',
      to: `${base}/registration`,
      icon: ClipboardList,
      permission: 'registration.manage',
    },
    { label: 'Results', to: `${base}/results`, icon: Trophy },
  ];
  const scope = { clubId: club.id, eventId };
  return items.filter((item) => !item.permission || can(item.permission, scope));
}
