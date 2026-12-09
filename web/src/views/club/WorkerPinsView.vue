<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Event worker PINs (phase-03 P3.7): one PIN per event-day role, so volunteers log in on their
     phones without an account. PINs are stored hashed and shown only right after they are made,
     so the cards (PIN and QR code) are printed then. Replaces rm's per-event role passwords. -->
<script setup>
import { KeyRound, Printer, Trash2 } from '@lucide/vue';
import { renderSVG } from 'uqr';
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as workersApi from '../../api/workers.js';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import { formatEventDate } from '../../eventForm.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import { pinLoginUrl } from '../../workers.js';

const route = useRoute();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<{ role: string, roleName: string }[]>} */
const roles = ref([]);
/** @type {import('vue').Ref<import('../../api/workers.js').WorkerPin[]>} */
const pins = ref([]);
/** @type {import('vue').Ref<string[]>} */
const lanUrls = ref([]);
/** The cards just made: the only time the PINs are known. */
/** @type {import('vue').Ref<Required<import('../../api/workers.js').WorkerPin>[]>} */
const cards = ref([]);
let loadCount = 0;

async function load() {
  const mine = ++loadCount;
  loading.value = true;
  error.value = '';
  event.value = null;
  cards.value = [];
  try {
    await clubs.load();
    const { event: found } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || found.clubId !== club.value?.id) return;
    const list = await workersApi.listPins(found.id);
    if (mine !== loadCount) return;
    event.value = found;
    roles.value = list.roles;
    pins.value = list.items;
    lanUrls.value = list.lanUrls;
    for (const r of list.roles) chosen[r.role] ??= false;
  } catch (err) {
    if (mine !== loadCount) return;
    if (!(err instanceof ApiError && err.status === 404)) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}
watch(() => [route.params.clubShort, route.params.id], load, { immediate: true });

const pinByRole = computed(() => new Map(pins.value.map((p) => [p.role, p])));
/** @type {Record<string, boolean>} */
const chosen = reactive({});
const chosenRoles = computed(() => roles.value.filter((r) => chosen[r.role]).map((r) => r.role));
const busy = ref(false);
// Optional end time. Empty means the end of the event's day; a past event, or one more than a
// week away, needs one (the server allows at most 7 days).
const until = ref('');
const untilError = ref('');

/** @param {number} ms */
const formatTime = (ms) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function make() {
  const current = event.value;
  if (!current || chosenRoles.value.length === 0) return;
  const replacing = chosenRoles.value.filter((role) => pinByRole.value.has(role));
  if (replacing.length > 0) {
    const names = replacing.map((role) => pinByRole.value.get(role)?.roleName).join(', ');
    const ok = await confirm.ask({
      title: 'Replace PINs?',
      message: `${names} already have a PIN. Anyone logged in with it will be logged out.`,
      confirmLabel: 'Replace',
      danger: true,
    });
    if (!ok) return;
  }
  untilError.value = '';
  const expiresAt = until.value ? new Date(until.value).getTime() : undefined;
  if (expiresAt !== undefined && Number.isNaN(expiresAt)) {
    untilError.value = 'Enter a date and time';
    return;
  }
  busy.value = true;
  try {
    const { items } = await workersApi.makePins(current.id, {
      roles: chosenRoles.value,
      ...(expiresAt === undefined ? {} : { expiresAt }),
    });
    cards.value = items;
    for (const item of items) {
      pins.value = [...pins.value.filter((p) => p.role !== item.role), item];
      chosen[item.role] = false;
    }
    toasts.success(`${items.length} PIN${items.length === 1 ? '' : 's'} ready. Print the cards now.`);
  } catch (err) {
    if (err instanceof ApiError && err.fields?.expiresAt) untilError.value = err.fields.expiresAt;
    toasts.error(err);
  } finally {
    busy.value = false;
  }
}

/** @param {import('../../api/workers.js').WorkerPin} pin */
async function remove(pin) {
  const current = event.value;
  if (!current) return;
  const ok = await confirm.ask({
    title: `Remove the ${pin.roleName} PIN?`,
    message: 'Anyone logged in with it will be logged out.',
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  try {
    await workersApi.removePin(current.id, pin.role);
    pins.value = pins.value.filter((p) => p.role !== pin.role);
    cards.value = cards.value.filter((c) => c.role !== pin.role);
    toasts.success(`${pin.roleName} PIN removed`);
  } catch (err) {
    toasts.error(err);
  }
}

/** @param {Required<import('../../api/workers.js').WorkerPin>} card */
function cardUrl(card) {
  return pinLoginUrl({
    origin: window.location.origin,
    lanUrls: lanUrls.value,
    clubShort: String(route.params.clubShort),
    eventId: Number(route.params.id),
    role: card.role,
    pin: card.pin,
  });
}

// QR codes stay black on white in every theme, or phones can't read them. The SVG is made here
// from our own URL, so showing it with v-html is safe.
/** @param {string} text */
const qrSvg = (text) => renderSVG(text, { pixelSize: 4, whiteColor: '#fff', blackColor: '#000' });

const print = () => window.print();
</script>

<template>
  <section class="stack">
    <p v-if="club && event" class="no-print"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <div class="no-print stack">
        <PageHeader title="Worker PINs" description="Volunteers log in on their phones with their role’s PIN. A PIN only works for this event." />
      </div>

      <div class="pins-layout">
        <form class="card stack pins-make no-print" @submit.prevent="make">
          <h2>Make PINs</h2>
          <p class="muted">PINs are shown only once, so print the cards right after making them.</p>
          <ul class="roles" data-testid="pin-roles">
            <li v-for="r in roles" :key="r.role">
              <label class="check check-top">
                <input v-model="chosen[r.role]" type="checkbox" />
                <span>
                  <strong>{{ r.roleName }}</strong>
                  <span v-if="pinByRole.get(r.role)" class="muted">
                    PIN until {{ formatTime(pinByRole.get(r.role)?.expiresAt ?? 0) }}
                  </span>
                  <span v-else class="muted">No PIN</span>
                </span>
              </label>
              <button
                v-if="pinByRole.get(r.role)"
                class="icon-btn"
                type="button"
                :aria-label="`Remove the ${r.roleName} PIN`"
                @click="remove(/** @type {any} */ (pinByRole.get(r.role)))"
              >
                <Trash2 :size="18" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <FormField
            v-model="until"
            label="Works until (optional)"
            type="datetime-local"
            hint="Leave empty for the end of the event’s day. At most 7 days from now."
            :error="untilError"
          />
          <div class="form-actions">
            <button class="btn btn-primary" type="submit" :disabled="busy || chosenRoles.length === 0">
              <KeyRound :size="18" aria-hidden="true" /> Make {{ chosenRoles.length || '' }} PIN{{ chosenRoles.length === 1 ? '' : 's' }}
            </button>
          </div>
        </form>

        <div class="pins-out">
          <template v-if="cards.length > 0">
            <div class="no-print form-actions">
              <button class="btn btn-primary" type="button" @click="print">
                <Printer :size="18" aria-hidden="true" /> Print cards
              </button>
            </div>
            <ul class="cards" data-testid="pin-cards">
            <li v-for="card in cards" :key="card.role" class="pin-card" :data-role="card.role">
              <p class="event">{{ event.name }} · {{ formatEventDate(event.date) }}</p>
              <h2>{{ card.roleName }}</h2>
              <p class="pin">PIN <strong data-testid="pin">{{ card.pin }}</strong></p>
              <div class="qr" aria-hidden="true" v-html="qrSvg(cardUrl(card))" />
              <p class="small">Scan to log in, or open <span class="url">{{ cardUrl(card).split('#')[0] }}</span> and enter the PIN.</p>
              <p class="small">Works until {{ formatTime(card.expiresAt) }}.</p>
            </li>
            </ul>
          </template>
          <div v-else class="pins-wait no-print" data-testid="pin-cards-empty">
            <KeyRound :size="28" aria-hidden="true" />
            <p><strong>The cards show here</strong></p>
            <p class="muted">Tick the roles that need a PIN and make them. Each card has the PIN and a QR code that logs the phone in.</p>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.roles {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.roles li {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
  border-bottom: var(--border-width) solid var(--color-border);
}
/* UI redesign step 15: the form beside the new cards on a laptop, so the cards are in view as
   soon as they're made; one column below that. */
.pins-layout {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}
.pins-out {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}
.pins-wait {
  display: grid;
  gap: var(--space-1);
  justify-items: center;
  padding: var(--space-5) var(--space-4);
  border: var(--border-width) dashed var(--color-border);
  border-radius: var(--radius-2);
  color: var(--color-text-muted);
  text-align: center;
}
.pins-wait p {
  max-width: 28rem;
  margin: 0;
}
.pins-wait strong {
  color: var(--color-text);
}
@media (min-width: 60rem) {
  .pins-layout {
    grid-template-columns: minmax(20rem, 28rem) minmax(0, 1fr);
  }
  .pins-make {
    position: sticky;
    top: var(--space-3);
  }
}
.check > span {
  display: grid;
}
.cards {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
  padding: 0;
  margin: 0;
  list-style: none;
}
.pin-card {
  display: grid;
  gap: var(--space-1);
  justify-items: center;
  padding: var(--space-3);
  border: var(--border-width) dashed var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  text-align: center;
  break-inside: avoid;
}
.pin-card h2 {
  margin: 0;
}
.pin strong {
  font-size: var(--font-size-5);
  letter-spacing: 0.15em;
}
.qr :deep(svg) {
  width: 10rem;
  height: 10rem;
}
.small {
  font-size: var(--font-size-1);
}
.url {
  word-break: break-all;
}
.event {
  margin: 0;
  font-size: var(--font-size-1);
}
@media print {
  .no-print {
    display: none;
  }
  .pins-layout {
    display: block;
  }
  .cards {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
