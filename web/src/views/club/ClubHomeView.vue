<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The club's front page. Sections fill in as later phases land; until then they say when. -->
<script setup>
import { CalendarPlus, ListOrdered, Radio, Settings, Trophy, UserCog, Users } from '@lucide/vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as seasonsApi from '../../api/seasons.js';
import EmptyState from '../../components/EmptyState.vue';
import { formatEventDate, splitByDate } from '../../eventForm.js';
import { localDate } from '../../memberForm.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';

const route = useRoute();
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
/** Season years, newest first, for the standings links. */
/** @type {import('vue').Ref<number[]>} */
const seasonYears = ref([]);
const showAllPast = ref(false);
const PAST_SHOWN = 5;
const byDate = computed(() => splitByDate(events.value, localDate(new Date())));
const pastShown = computed(() =>
  showAllPast.value ? byDate.value.past : byDate.value.past.slice(0, PAST_SHOWN),
);

async function load() {
  await clubs.load().catch(() => {});
  loaded.value = true;
  eventsError.value = '';
  if (!club.value) return;
  const clubId = club.value.id;
  seasonsApi
    .listSeasons(clubId)
    .then(({ items }) => {
      if (club.value?.id === clubId) seasonYears.value = items.map((s) => s.year);
    })
    .catch(() => {
      seasonYears.value = [];
    });
  try {
    events.value = (await eventsApi.listEvents(clubId)).items;
  } catch (err) {
    eventsError.value = err instanceof Error ? err.message : String(err);
  }
}
onMounted(load);
watch(() => route.params.clubShort, load);
</script>

<template>
  <section class="stack">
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

      <section class="stack" aria-labelledby="events-heading">
        <h2 id="events-heading">Events</h2>
        <p v-if="eventsError" class="alert" role="alert">{{ eventsError }}</p>
        <EmptyState
          v-else-if="events.length === 0"
          title="No events yet"
          :text="canManageEvents ? 'Create the first event of the season.' : 'Events will be listed here.'"
        />
        <template v-else>
          <ul v-if="byDate.upcoming.length > 0" class="events" data-testid="upcoming-events">
            <li v-for="(ev, i) in byDate.upcoming" :key="ev.id">
              <RouterLink class="card event-link" :class="{ next: i === 0 }" :to="`/c/${club.shortName}/events/${ev.id}`">
                <span class="event-name">{{ ev.name }}</span>
                <span class="muted">{{ formatEventDate(ev.date) }}<template v-if="ev.locationName"> · {{ ev.locationName }}</template></span>
                <span v-if="ev.isLive" class="live"><Radio :size="14" aria-hidden="true" /> Live</span>
                <span v-else-if="i === 0" class="tag">Next event</span>
              </RouterLink>
            </li>
          </ul>
          <template v-if="byDate.past.length > 0">
            <h3>Past events</h3>
            <ul class="events" data-testid="past-events">
              <li v-for="ev in pastShown" :key="ev.id">
                <RouterLink class="card event-link" :to="`/c/${club.shortName}/events/${ev.id}`">
                  <span class="event-name">{{ ev.name }}</span>
                  <span class="muted">{{ formatEventDate(ev.date) }}</span>
                  <span v-if="ev.isLive" class="live"><Radio :size="14" aria-hidden="true" /> Live</span>
                </RouterLink>
              </li>
            </ul>
            <button
              v-if="byDate.past.length > PAST_SHOWN && !showAllPast"
              class="btn-link"
              type="button"
              @click="showAllPast = true"
            >
              Show all {{ byDate.past.length }} past events
            </button>
          </template>
        </template>
      </section>

      <ul class="sections">
        <li class="card section" data-testid="standings-links">
          <Trophy :size="22" aria-hidden="true" />
          <h2>Season standings</h2>
          <p v-if="seasonYears.length === 0" class="muted">Standings appear once the club has a season.</p>
          <p v-else>
            <template v-for="(y, i) in seasonYears.slice(0, 3)" :key="y">
              <template v-if="i > 0"> · </template>
              <RouterLink :to="`/c/${club.shortName}/seasons/${y}/standings`">{{ y }}</RouterLink>
            </template>
          </p>
        </li>
      </ul>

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

      <p v-if="canAddClub"><RouterLink to="/clubs/new">Add another club</RouterLink></p>
      <p v-if="canAddClub"><RouterLink to="/import-rm">Import from RM 2</RouterLink></p>
      <p v-if="auth.can('backups.manage')"><RouterLink to="/backups">Backups</RouterLink></p>
      <p class="muted"><RouterLink to="/about">About this server</RouterLink></p>
    </template>
  </section>
</template>

<style scoped>
.title-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
}
.events {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
.event-link {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
  color: var(--color-text);
  text-decoration: none;
}
.event-link:hover,
.event-link.next {
  border-color: var(--color-accent);
}
.event-name {
  font-weight: 600;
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
  grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
  padding: 0;
  list-style: none;
}
.section h2,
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
</style>
