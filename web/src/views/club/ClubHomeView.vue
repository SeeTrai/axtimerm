<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The club's front page as a race-day launchpad (UI redesign, step 4): the live, today's or next
     event up top with its numbers and its results, the race-day screens this login may open, the
     season's events, and live leaders beside them. On a phone the results come first. -->
<script setup>
import {
  CalendarPlus,
  ListOrdered,
  Radio,
  Settings,
  Star,
  UserCog,
  Users,
} from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as seasonsApi from '../../api/seasons.js';
import { FEATURED_LABELS, featuredEvent, screenCards } from '../../clubHome.js';
import EmptyState from '../../components/EmptyState.vue';
import LiveBanner from '../../components/LiveBanner.vue';
import { useEventResults } from '../../composables/useEventResults.js';
import { formatEventDate, splitByDate } from '../../eventForm.js';
import { localDate } from '../../memberForm.js';
import { useConnectionStatus } from '../../realtime/socket.js';
import { bestText, loadStarred, paxOrder, statCards } from '../../results.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import ClubHomeExtras from './ClubHomeExtras.vue';

const route = useRoute();
/** The wide layout (75rem, as in the styles below): the standings and QR code join the right-hand
    column. Below it they follow the events, in the page's own order for keyboards and readers. */
const wideQuery = typeof window === 'undefined' ? null : window.matchMedia('(min-width: 75rem)');
const wide = ref(wideQuery?.matches ?? false);
/** @param {MediaQueryListEvent} e */
const onWide = (e) => {
  wide.value = e.matches;
};
const auth = useAuthStore();
const clubs = useClubsStore();
const loaded = ref(false);

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
// On a one-club install `/` comes straight here, so this is where the owner finds "Add a club".
const canAddClub = computed(() => auth.can('clubs.create'));
const canManage = computed(() => (club.value ? auth.can('club.manage', { clubId: club.value.id }) : false));
const canManageMembers = computed(() =>
  club.value ? auth.can('members.manage', { clubId: club.value.id }) : false,
);
const canManageEvents = computed(() =>
  club.value ? auth.can('events.manage', { clubId: club.value.id }) : false,
);

/** @type {import('vue').Ref<import('../../api/events.js').Event[]>} */
const events = ref([]);
const eventsError = ref('');
/** @type {import('vue').Ref<import('../../api/seasons.js').Season[]>} */
const seasons = ref([]);
const showAllPast = ref(false);
const PAST_SHOWN = 5;
const today = localDate(new Date());
const byDate = computed(() => splitByDate(events.value, today));
const pastShown = computed(() =>
  showAllPast.value ? byDate.value.past : byDate.value.past.slice(0, PAST_SHOWN),
);

// --- The lead event ------------------------------------------------------------------------

const featured = computed(() => featuredEvent(events.value, today));
/** The lead event with its run groups, and its registration counts. */
/** @type {import('vue').Ref<{ event: import('../../api/events.js').Event, counts: import('../../api/events.js').EventCounts } | null>} */
const detail = ref(null);
/** Live results only for an event happening now: the stream is cheap, but not free on a Pi. */
const resultsEventId = computed(() => {
  const f = featured.value;
  return f && (f.kind === 'live' || f.kind === 'today') ? f.event.id : null;
});
const results = useEventResults(resultsEventId);
const hasResults = computed(() => results.items.value.some((p) => p.bestMs > 0));
const runCount = computed(() => results.items.value.reduce((n, p) => n + p.totalRuns, 0));
const topTimes = computed(() =>
  statCards(results.stats.value, results.items.value)
    .filter((c) => c.key === 'ttod' || c.key === 'pax' || c.key === 'womens')
    .slice(0, 3),
);
const paxLeaders = computed(() =>
  paxOrder(results.items.value)
    .filter((p) => p.rankPax > 0 && p.bestPaxMs > 0)
    .slice(0, 5),
);
const starred = ref(loadStarred(typeof localStorage === 'undefined' ? null : localStorage));
const myDrivers = computed(() =>
  results.items.value.filter((p) => starred.value.has(p.carNumber)).slice(0, 4),
);
/** Short labels, so the top-times card stays one line per time. */
const TOP_LABELS = /** @type {Record<string, string>} */ ({ ttod: 'Top time', pax: 'PAX', womens: 'Ladies' });
/** "Session 1 of 2 · Red on course" while the event runs. */
const sessionText = computed(() => {
  const ev = detail.value?.event;
  if (!ev || featured.value?.kind !== 'live') return '';
  const group = ev.runGroups?.find((g) => g.id === ev.currentRunGroupId);
  const session = ev.sessions > 1 ? `Session ${ev.currentSession} of ${ev.sessions}` : '';
  return [session, group ? `${group.name} on course` : ''].filter(Boolean).join(' · ');
});
const screens = computed(() =>
  club.value && featured.value ? screenCards(club.value, featured.value.event.id, auth.can) : [],
);
const hasStaffScreens = computed(() => screens.value.some((s) => s.staff));
const eventBase = computed(() =>
  club.value && featured.value ? `/c/${club.value.shortName}/events/${featured.value.event.id}` : '',
);

// --- Season standings ----------------------------------------------------------------------

/** The PAX board of the lead event's season (or the newest season), top five. */
/** @type {import('vue').Ref<import('../../api/seasons.js').StandingsEntry[]>} */
const standings = ref([]);
const standingsSeason = computed(() => {
  const id = featured.value?.event.seasonId;
  return seasons.value.find((s) => s.id === id) ?? seasons.value[0] ?? null;
});
/** @param {number} e3 */
const pointsText = (e3) => (e3 / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 });

// Bumped on every load: a slow answer for another club (or an older read) is dropped.
let loadCount = 0;
async function load() {
  const mine = ++loadCount;
  // Nothing of the previous club may stay on screen under this club's address.
  events.value = [];
  seasons.value = [];
  eventsError.value = '';
  await clubs.load().catch(() => {});
  if (mine !== loadCount) return;
  loaded.value = true;
  if (!club.value) return;
  await Promise.all([loadSeasons(mine), loadEvents(mine)]);
}
/** @param {number} mine */
async function loadSeasons(mine) {
  const clubId = club.value?.id;
  if (!clubId) return;
  try {
    const { items } = await seasonsApi.listSeasons(clubId);
    if (mine === loadCount) seasons.value = [...items].sort((a, b) => b.year - a.year);
  } catch {
    // Keep what is shown; the next refresh tries again.
  }
}
/** @param {number} mine @param {{ quiet?: boolean }} [options] */
async function loadEvents(mine, { quiet = false } = {}) {
  const clubId = club.value?.id;
  if (!clubId) return;
  try {
    const { items } = await eventsApi.listEvents(clubId);
    if (mine !== loadCount) return;
    events.value = items;
    eventsError.value = '';
  } catch (err) {
    if (mine === loadCount && !quiet) {
      eventsError.value = err instanceof Error ? err.message : String(err);
    }
  }
}
/** @param {number} id */
async function loadDetail(id) {
  try {
    const got = await eventsApi.getEvent(id);
    if (featured.value?.event.id === id) detail.value = got;
  } catch {
    // The card still shows the event from the list.
  }
}
/** @param {number} id */
async function loadStandings(id) {
  try {
    const board = await seasonsApi.getStandings(id, { board: 'pax' });
    if (standingsSeason.value?.id === id) standings.value = board.entries.slice(0, 5);
  } catch {
    // No standings yet (no points tables): the card keeps its links.
  }
}
watch(
  () => featured.value?.event.id,
  (id) => {
    detail.value = null;
    if (id) loadDetail(id);
  },
);
watch(
  () => standingsSeason.value?.id,
  (id) => {
    standings.value = [];
    if (id) loadStandings(id);
  },
);

// On race day the counts, the session, which event is live and the standings all move while
// this page stays open: read them again every half minute while it is in view, when it comes
// back into view, and when the connection comes back. Each read is a few ms on the server.
const REFRESH_MS = 30_000;
/** @type {ReturnType<typeof setInterval> | undefined} */
let timer;
async function refresh() {
  if (document.visibilityState !== 'visible' || !club.value) return;
  await loadEvents(loadCount, { quiet: true });
  const id = featured.value?.event.id;
  if (id) loadDetail(id);
  const seasonId = standingsSeason.value?.id;
  if (seasonId) loadStandings(seasonId);
}
const { status } = useConnectionStatus();
watch(status, (now, before) => {
  if (now === 'connected' && before && before !== 'connected') refresh();
});
onMounted(() => {
  wideQuery?.addEventListener('change', onWide);
  load();
  timer = setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);
});
onBeforeUnmount(() => {
  wideQuery?.removeEventListener('change', onWide);
  loadCount++;
  clearInterval(timer);
  document.removeEventListener('visibilitychange', refresh);
});
watch(() => route.params.clubShort, load);
</script>

<template>
  <section class="home">
    <EmptyState v-if="loaded && !club" title="No club here" text="There is no club at this address.">
      <RouterLink class="btn" to="/">Choose a club</RouterLink>
    </EmptyState>
    <template v-else-if="club">
      <div class="title-row">
        <h1>{{ club.name }}</h1>
        <RouterLink v-if="canManageEvents" class="btn btn-primary" :to="`/c/${club.shortName}/events/new`">
          <CalendarPlus :size="18" aria-hidden="true" /> New event
        </RouterLink>
      </div>

      <LiveBanner v-if="canManage" :key="club.id" :club-id="club.id" :short-name="club.shortName" />

      <div class="home-grid">
        <section v-if="featured" class="hero" :class="`is-${featured.kind}`" aria-labelledby="featured-heading" data-testid="featured-event">
          <div class="hero-top">
            <div class="hero-text">
              <span class="kind">
                <Radio v-if="featured.kind === 'live'" :size="14" aria-hidden="true" />
                {{ FEATURED_LABELS[featured.kind] }}
              </span>
              <h2 id="featured-heading"><RouterLink :to="eventBase">{{ featured.event.name }}</RouterLink></h2>
              <p class="hero-meta">
                {{ formatEventDate(featured.event.date) }}<template v-if="featured.event.locationName"> · {{ featured.event.locationName }}</template><template v-if="sessionText"> · {{ sessionText }}</template>
              </p>
            </div>
            <div class="hero-actions">
              <RouterLink class="btn btn-primary" :to="`${eventBase}/results`">{{ featured.kind === 'live' ? 'Live results' : 'Results' }}</RouterLink>
              <RouterLink v-if="featured.kind === 'live'" class="btn hero-btn" :to="`${eventBase}/on-course`">On course</RouterLink>
              <RouterLink v-if="canManageEvents" class="btn hero-btn" :to="`${eventBase}/setup`">Event setup</RouterLink>
            </div>
          </div>
          <dl v-if="detail && featured.kind !== 'last'" class="stats" data-testid="featured-stats">
            <div><dt>registered</dt><dd>{{ detail.counts.registered }}</dd></div>
            <div><dt>checked in</dt><dd>{{ detail.counts.checkedIn }}</dd></div>
            <div><dt>teched</dt><dd>{{ detail.counts.teched }}</dd></div>
            <div v-if="resultsEventId"><dt>runs so far</dt><dd>{{ runCount }}</dd></div>
          </dl>
        </section>

        <!-- The right-hand column on a wide screen: the leaders, then the standings and the QR code,
             from the top. On smaller screens its parts take their own places in the one column. -->
        <div class="rail" data-testid="home-rail">
        <aside v-if="hasResults || myDrivers.length || standings.length" class="side" aria-label="Leaders">
          <section v-if="myDrivers.length" class="card panel" aria-labelledby="mine-heading">
            <div class="panel-head">
              <h2 id="mine-heading"><Star :size="16" aria-hidden="true" /> My drivers</h2>
              <span class="muted small">starred</span>
            </div>
            <ul class="rows">
              <li v-for="p in myDrivers" :key="p.id">
                <strong class="num car">{{ p.carNumber }}</strong>
                <span class="grow">{{ p.firstName }} {{ p.lastName }}
                  <span class="muted small block">
                    <template v-if="p.rankClass > 0">P{{ p.rankClass }} in {{ p.className }}</template><template v-if="p.rankPax > 0"> · P{{ p.rankPax }} PAX</template>
                  </span>
                </span>
                <strong class="num time">{{ bestText(p.bestMs) }}</strong>
              </li>
            </ul>
          </section>

          <section v-if="topTimes.length" class="card panel" aria-labelledby="tops-heading" data-testid="top-times">
            <div class="panel-head">
              <h2 id="tops-heading">Top times</h2>
              <RouterLink class="small" :to="`${eventBase}/results`">All results</RouterLink>
            </div>
            <ul class="rows">
              <li v-for="c in topTimes" :key="c.key">
                <span class="muted small label">{{ TOP_LABELS[c.key] ?? c.label }}</span>
                <span class="grow">{{ c.driver?.firstName }} {{ c.driver?.lastName }} <span class="muted small">{{ c.driver?.className }}</span></span>
                <strong class="num time">{{ c.text }}</strong>
              </li>
            </ul>
          </section>

          <section v-if="paxLeaders.length" class="card panel" aria-labelledby="pax-heading" data-testid="pax-leaders">
            <div class="panel-head">
              <h2 id="pax-heading">PAX leaders {{ featured?.kind === 'live' ? 'now' : 'today' }}</h2>
              <RouterLink class="small" :to="`${eventBase}/results?tab=pax`">PAX results</RouterLink>
            </div>
            <ol class="rows">
              <li v-for="p in paxLeaders" :key="p.id">
                <span class="num muted pos">{{ p.rankPax }}</span>
                <span class="grow">{{ p.firstName }} {{ p.lastName }} <span class="muted small">{{ p.className }}</span></span>
                <strong class="num time">{{ bestText(p.bestPaxMs) }}</strong>
              </li>
            </ol>
          </section>

          <section v-if="standings.length && standingsSeason" class="card panel" aria-labelledby="board-heading">
            <div class="panel-head">
              <h2 id="board-heading">{{ standingsSeason.year }} standings · PAX</h2>
              <RouterLink class="small" :to="`/c/${club.shortName}/seasons/${standingsSeason.year}/standings?board=pax`">Standings</RouterLink>
            </div>
            <ol class="rows">
              <li v-for="e in standings" :key="e.memberId">
                <span class="num muted pos">{{ e.rank }}</span>
                <span class="grow">{{ e.name }}</span>
                <strong class="num">{{ pointsText(e.totalWithDropsE3) }}</strong>
              </li>
            </ol>
          </section>
        </aside>

        <!-- Only here on a wide screen: smaller screens show it after the events. -->
        <ClubHomeExtras v-if="wide" :short-name="club.shortName" :seasons="seasons" :event-base="eventBase" />
        </div>

        <section v-if="featured" class="screens" aria-labelledby="screens-heading" data-testid="screens">
          <div class="section-head">
            <h2 id="screens-heading">{{ hasStaffScreens ? 'Race-day screens' : 'Follow the event' }}</h2>
            <span class="muted small">{{ hasStaffScreens ? 'Open one per laptop, tablet or phone' : 'Live on any phone on the event Wi-Fi' }}</span>
          </div>
          <ul class="screen-grid">
            <li v-for="s in screens" :key="s.to">
              <RouterLink class="screen" :class="{ staff: s.staff }" :to="s.to">
                <span class="screen-name"><component :is="s.icon" :size="18" aria-hidden="true" /> {{ s.label }}</span>
                <span class="muted small">{{ s.text }}</span>
              </RouterLink>
            </li>
          </ul>
        </section>

        <section class="events-panel" aria-labelledby="events-heading">
          <div class="section-head">
            <h2 id="events-heading">Events</h2>
          </div>
          <p v-if="eventsError" class="alert" role="alert">{{ eventsError }}</p>
          <EmptyState
            v-else-if="events.length === 0"
            title="No events yet"
            :text="canManageEvents ? 'Create the first event of the season.' : 'Events will be listed here.'"
          />
          <div v-else class="card event-table">
            <template v-if="byDate.upcoming.length > 0">
              <h3 class="table-head">Coming up</h3>
              <ul class="event-rows" data-testid="upcoming-events">
                <li v-for="(ev, i) in byDate.upcoming" :key="ev.id">
                  <span class="muted date">{{ formatEventDate(ev.date) }}</span>
                  <RouterLink class="event-name" :to="`/c/${club.shortName}/events/${ev.id}`">{{ ev.name }}</RouterLink>
                  <span v-if="ev.isLive" class="live"><Radio :size="14" aria-hidden="true" /> Live</span>
                  <span v-else-if="i === 0" class="tag">Next event</span>
                  <span v-else />
                  <RouterLink class="small" :to="`/c/${club.shortName}/events/${ev.id}/results`">Results</RouterLink>
                </li>
              </ul>
            </template>
            <template v-if="byDate.past.length > 0">
              <h3 class="table-head">Past events</h3>
              <ul class="event-rows" data-testid="past-events">
                <li v-for="ev in pastShown" :key="ev.id">
                  <span class="muted date">{{ formatEventDate(ev.date) }}</span>
                  <RouterLink class="event-name" :to="`/c/${club.shortName}/events/${ev.id}`">{{ ev.name }}</RouterLink>
                  <span v-if="ev.isLive" class="live"><Radio :size="14" aria-hidden="true" /> Live</span>
                  <span v-else />
                  <RouterLink class="small" :to="`/c/${club.shortName}/events/${ev.id}/results`">Results</RouterLink>
                </li>
              </ul>
              <button
                v-if="byDate.past.length > PAST_SHOWN && !showAllPast"
                class="btn-link show-all"
                type="button"
                @click="showAllPast = true"
              >
                Show all {{ byDate.past.length }} past events
              </button>
            </template>
          </div>
        </section>

        <ClubHomeExtras v-if="!wide" :short-name="club.shortName" :seasons="seasons" :event-base="eventBase" />
      </div>

      <template v-if="canManage || canManageMembers">
        <h2>Club admin</h2>
        <ul class="sections">
          <li v-if="canManageMembers">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/members`">
              <Users :size="22" aria-hidden="true" />
              <h3>Members</h3>
              <p class="muted">Drivers, car numbers, contact details and cars.</p>
            </RouterLink>
          </li>
          <li v-if="canManage">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/seasons`">
              <ListOrdered :size="22" aria-hidden="true" />
              <h3>Seasons and classes</h3>
              <p class="muted">Classes, PAX indexes and points tables.</p>
            </RouterLink>
          </li>
          <li v-if="canManage">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/users`">
              <UserCog :size="22" aria-hidden="true" />
              <h3>Users</h3>
              <p class="muted">Logins and roles for event day.</p>
            </RouterLink>
          </li>
          <li v-if="canManage">
            <RouterLink class="card section link" :to="`/c/${club.shortName}/admin/settings`">
              <Settings :size="22" aria-hidden="true" />
              <h3>Club settings</h3>
              <p class="muted">Name, web address, cone penalty, car numbers.</p>
            </RouterLink>
          </li>
        </ul>
      </template>

      <p class="footer-links">
        <RouterLink v-if="canAddClub" to="/clubs/new">Add another club</RouterLink>
        <RouterLink v-if="canAddClub" to="/import-rm">Import from RM 2</RouterLink>
        <RouterLink v-if="auth.can('backups.manage')" to="/backups">Backups</RouterLink>
        <RouterLink v-if="auth.can('server.manage')" to="/server">Server settings</RouterLink>
        <RouterLink to="/about">About this server</RouterLink>
      </p>
    </template>
  </section>
</template>

<style scoped>
/* One column on phones and tablets: the lead event, then the leaders and the screens (leaders
   first on a phone, screens first on a tablet), the events, the standings and the QR code. A
   flex column, so a part that isn't shown (no leaders yet) leaves no empty gap. From 75rem the
   right-hand column (.rail) holds the leaders, standings and QR code, from the top (the script's
   `wide` moves the standings and QR code there, so the page's order still matches the screen). */
.home {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.title-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}
.home-grid {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.rail {
  display: contents;
}
.hero {
  order: 1;
}
.side {
  order: 2;
}
.screens {
  order: 3;
}
.events-panel {
  order: 4;
}
.extras {
  order: 5;
}
/* A tablet runs the event: the screens come before the leaders. */
@media (min-width: 40rem) {
  .side {
    order: 3;
  }
  .screens {
    order: 2;
  }
}
@media (min-width: 75rem) {
  .home-grid {
    display: grid;
    grid-template-areas: 'hero rail' 'screens rail' 'events rail';
    grid-template-columns: minmax(0, 1fr) minmax(20rem, 26rem);
    /* The right column is often the tallest: its extra height goes to the last row, so the lead
       event and the screens keep their own heights. */
    grid-template-rows: auto auto 1fr;
    align-items: start;
  }
  .hero {
    grid-area: hero;
  }
  .screens {
    grid-area: screens;
  }
  .events-panel {
    grid-area: events;
  }
  .rail {
    display: flex;
    grid-area: rail;
    flex-direction: column;
    gap: var(--space-3);
  }
}

/* The lead event: a strong block in every theme, built from the theme's own tokens. */
.hero {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-5);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-3);
  background: var(--color-surface);
}
.hero.is-live {
  border-color: var(--color-accent);
  box-shadow: inset 0 0 0 var(--border-width) var(--color-accent);
}
.hero-top {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-4);
  align-items: flex-start;
}
.hero-text {
  display: grid;
  flex: 1 1 18rem;
  gap: var(--space-1);
  min-width: 0;
}
.kind {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--color-accent);
  font-size: var(--font-size-1);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.is-live .kind {
  color: var(--color-danger);
}
.hero h2 {
  font-size: var(--font-size-5);
  line-height: 1.15;
}
.hero h2 a {
  color: var(--color-text);
  text-decoration: none;
}
.hero h2 a:hover {
  text-decoration: underline;
}
.hero-meta {
  color: var(--color-text-muted);
}
.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
  gap: var(--space-2);
  margin: 0;
}
.stats div {
  display: flex;
  flex-direction: column-reverse;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.stats dt {
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.stats dd {
  margin: 0;
  font-size: var(--font-size-4);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.side {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.panel h2,
.section-head h2 {
  font-size: var(--font-size-3);
}
.panel-head,
.section-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
}
.panel-head h2 {
  display: inline-flex;
  flex: 1;
  gap: var(--space-1);
  align-items: center;
}
.rows {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.rows li {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  min-height: var(--space-6);
}
.grow {
  flex: 1;
  min-width: 0;
}
.block {
  display: block;
}
.num {
  font-variant-numeric: tabular-nums;
}
.pos {
  min-width: 2ch;
}
.car {
  min-width: 3ch;
}
.label {
  flex: none;
  width: 4.5rem;
}
.time {
  font-family: var(--font-mono);
}
.small {
  font-size: var(--font-size-1);
}

.screens,
.events-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* Two across on a phone, four from a tablet up: the four public screens fill one row and the
   twelve staff screens three, with no card left alone on a row. */
.screen-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
@media (min-width: 40rem) {
  .screen-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.screen {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  height: 100%;
  min-height: calc(var(--tap-target) * 1.6);
  padding: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  color: var(--color-text);
  text-decoration: none;
}
.screen:hover {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.screen-name {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  font-weight: 700;
}

.event-table {
  padding: 0;
  overflow: hidden;
}
.table-head {
  padding: var(--space-2) var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
  background: var(--color-surface-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.event-rows {
  padding: 0;
  margin: 0;
  list-style: none;
}
.event-rows li {
  display: grid;
  grid-template-columns: minmax(8rem, 11rem) minmax(0, 1fr) auto auto;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
}
@media (max-width: 40rem) {
  .event-rows li {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
  .event-rows .date {
    grid-column: 1 / -1;
    font-size: var(--font-size-1);
  }
}
.event-name {
  color: var(--color-text);
  font-weight: 600;
  text-decoration: none;
}
.event-name:hover {
  text-decoration: underline;
}
.show-all {
  margin: var(--space-2) var(--space-3);
}
.tag {
  font-size: var(--font-size-1);
  color: var(--color-accent);
  font-weight: 600;
}
.live {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-size: var(--font-size-1);
  color: var(--color-danger);
  font-weight: 600;
}

.sections {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
  padding: 0;
  list-style: none;
}
.section h3 {
  margin: var(--space-2) 0 var(--space-1);
  font-size: var(--font-size-3);
}
.section p {
  margin: 0;
}
.link {
  display: block;
  height: 100%;
  color: var(--color-text);
  text-decoration: none;
}
.link:hover {
  border-color: var(--color-accent);
}
.footer-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  color: var(--color-text-muted);
}
</style>
