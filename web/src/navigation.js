// SPDX-License-Identifier: GPL-3.0-only
import { Cable, FlaskConical, House, ListOrdered, Settings, UserCog, Users } from '@lucide/vue';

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
