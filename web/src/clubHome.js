// SPDX-License-Identifier: AGPL-3.0-only

// The club home as a race-day launchpad (UI redesign, step 4): which event leads the page, and the
// screens to open for it. Pure, so it is tested without a browser.

import { Car, Medal, Megaphone, Trophy } from '@lucide/vue';
import { splitByDate } from './eventForm.js';
import { eventNav } from './navigation.js';

/** @typedef {'live' | 'today' | 'next' | 'last'} FeaturedKind */

/** What the lead card says about its event. @type {Readonly<Record<FeaturedKind, string>>} */
export const FEATURED_LABELS = Object.freeze({
  live: 'Live now',
  today: 'Today',
  next: 'Next event',
  last: 'Last event',
});

/**
 * The event the page leads with: the live one, else today's, else the next one, else the last
 * one held. `null` for a club with no events.
 * @template {{ date: string, isLive: boolean }} E
 * @param {readonly E[]} events
 * @param {string} today YYYY-MM-DD, local
 * @returns {{ event: E, kind: FeaturedKind } | null}
 */
export function featuredEvent(events, today) {
  const live = events.find((e) => e.isLive);
  if (live) return { event: live, kind: 'live' };
  const { upcoming, past } = splitByDate([...events], today);
  if (upcoming[0])
    return { event: upcoming[0], kind: upcoming[0].date === today ? 'today' : 'next' };
  if (past[0]) return { event: past[0], kind: 'last' };
  return null;
}

/** One line under each screen's name. @type {Readonly<Record<string, string>>} */
const SCREEN_TEXT = Object.freeze({
  'Time Keeper': 'Times, cones and the finish order',
  'Cone Counter': 'Cone calls from the course stations',
  'Car Queuer': 'Line cars up at the start',
  'Manual Timer': 'A stopwatch when there is no timer',
  'Check-in': 'Drivers arriving at the event',
  Workers: 'Volunteers checking in for jobs',
  Tech: 'Safety inspection sign-off',
  Registration: 'Sign up, edit and pay',
  Results: 'Live class, PAX and overall results',
  Announcer: 'Live feed, leaders and battles',
  'On course': 'Cars on course with running clocks',
  Leaderboard: 'Season standings as of this event',
});

/**
 * @typedef {object} ScreenCard
 * @property {string} label
 * @property {string} to
 * @property {import('vue').Component} icon
 * @property {string} text
 * @property {boolean} staff Needs a login (or an event PIN) with the right permission.
 */

/**
 * The race-day screens for an event: the ones this login may open (the event bar's list), then
 * the public ones anyone on the Wi-Fi can open.
 * @param {{ id: number, shortName: string }} club
 * @param {number} eventId
 * @param {Parameters<typeof eventNav>[2]} can
 * @returns {ScreenCard[]}
 */
export function screenCards(club, eventId, can) {
  const base = `/c/${club.shortName}/events/${eventId}`;
  const staff = eventNav(club, eventId, can)
    .filter((item) => item.permission)
    .map((item) => ({
      label: item.label,
      to: item.to,
      icon: item.icon,
      text: SCREEN_TEXT[item.label] ?? '',
      staff: true,
    }));
  const open = [
    { label: 'Results', to: `${base}/results`, icon: Trophy },
    { label: 'Announcer', to: `${base}/announcer`, icon: Megaphone },
    { label: 'On course', to: `${base}/on-course`, icon: Car },
    { label: 'Leaderboard', to: `${base}/leaderboard`, icon: Medal },
  ].map((item) => ({ ...item, text: SCREEN_TEXT[item.label], staff: false }));
  return [...staff, ...open];
}
