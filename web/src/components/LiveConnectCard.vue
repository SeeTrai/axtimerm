<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Connecting a club to live.axti.me (phase-10 P10.7b), in club settings and at the end of the
     setup wizard. "Connect to live.axti.me" asks live for a pairing code; the person approves it
     on live (here, or on a phone with the QR code) and RM's server collects the key by itself.
     Without internet, a connect code made on live can be typed in instead, and pasting a key
     stays under Advanced. The key is never shown: it goes from live's server to RM's. -->
<script setup>
import { renderSVG } from 'uqr';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ApiError } from '../api/client.js';
import * as syncApi from '../api/sync.js';
import { linkActive, linkStatusText } from '../liveSync.js';
import { useConfirmStore } from '../stores/confirm.js';
import { useToastsStore } from '../stores/toasts.js';

const props = defineProps({
  clubId: { type: Number, required: true },
  /** `setup`: the short offer at the end of the setup wizard, with Not now. */
  variant: { type: String, default: 'settings' },
});
const emit = defineEmits(['dismiss']);

const POLL_MS = 3000;
const toasts = useToastsStore();
const confirm = useConfirmStore();
/**
 * Raised by every change this card makes: a status read that started before one is dropped, so
 * it can't undo a Cancel or a Start again.
 */
let version = 0;
/** The first read failed: the card shows the error and a Retry. */
const loadFailed = ref(false);
/** @type {import('vue').Ref<import('../api/sync.js').ClubSync | null>} */
const state = ref(null);
const busy = ref(false);
const error = ref('');
const offline = ref(false);
const showCode = ref(false);
const connectCode = ref('');
const codeError = ref('');
const key = ref('');
const keyError = ref('');
const result = ref('');
const now = ref(Date.now());

const link = computed(() => state.value?.link ?? null);
const pairing = computed(() => (link.value?.kind === 'pairing' ? link.value : null));
const qr = computed(() =>
  pairing.value?.url && linkActive(pairing.value)
    ? renderSVG(pairing.value.url, { pixelSize: 4, whiteColor: '#fff', blackColor: '#000' })
    : '',
);
const setup = computed(() => props.variant === 'setup');

/** @param {unknown} err */
const messageOf = (err) => (err instanceof Error ? err.message : String(err));

async function load() {
  if (busy.value) return;
  const started = version;
  try {
    const was = state.value;
    const read = await syncApi.getClubSync(props.clubId);
    if (started !== version) return;
    state.value = read;
    loadFailed.value = false;
    now.value = Date.now();
    if (was && !was.hasKey && state.value.hasKey) {
      toasts.success(`Connected to ${state.value.club?.name ?? 'the club'} on live.axti.me`);
    }
  } catch (err) {
    if (started !== version) return;
    error.value = messageOf(err);
    loadFailed.value = state.value === null;
  }
}

/**
 * @param {() => Promise<import('../api/sync.js').ClubSync>} call
 * @returns {Promise<boolean>}
 */
async function act(call) {
  version += 1;
  busy.value = true;
  error.value = '';
  try {
    state.value = await call();
    now.value = Date.now();
    return true;
  } catch (err) {
    error.value = messageOf(err);
    return false;
  } finally {
    busy.value = false;
  }
}

async function connect() {
  offline.value = false;
  const ok = await act(() => syncApi.startLink(props.clubId));
  // Live couldn't be reached: offer the connect code instead.
  if (!ok) {
    offline.value = true;
    showCode.value = true;
  }
}

async function sendCode() {
  version += 1;
  codeError.value = '';
  busy.value = true;
  try {
    state.value = await syncApi.sendConnectCode(props.clubId, connectCode.value.trim());
    connectCode.value = '';
    if (state.value.hasKey) toasts.success('Connected to live.axti.me');
  } catch (err) {
    codeError.value =
      err instanceof ApiError && err.fields?.code ? err.fields.code : messageOf(err);
  } finally {
    busy.value = false;
  }
}

/** @param {string | null} value */
async function saveKey(value) {
  version += 1;
  keyError.value = '';
  result.value = '';
  busy.value = true;
  try {
    state.value = await syncApi.setClubKey(props.clubId, value);
    key.value = '';
    toasts.success(value ? 'Club key saved' : 'Club key removed');
    if (value) await test();
  } catch (err) {
    keyError.value = err instanceof ApiError && err.fields?.key ? err.fields.key : messageOf(err);
  } finally {
    busy.value = false;
  }
}

async function test() {
  busy.value = true;
  result.value = '';
  try {
    const res = await syncApi.testClubKey(props.clubId);
    result.value = res.ok
      ? `The key belongs to ${res.club.name} on ${state.value?.server ?? 'live.axti.me'}.`
      : res.message;
    if (res.ok) await load();
  } catch (err) {
    result.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}

async function disconnect() {
  const ok = await confirm.ask({
    title: 'Disconnect from live.axti.me?',
    message:
      'This computer forgets the club key and stops sending results online. The club’s other computers stay connected; connecting again takes a new pairing.',
    confirmLabel: 'Disconnect',
    danger: true,
  });
  if (!ok) return;
  version += 1;
  busy.value = true;
  error.value = '';
  try {
    const res = await syncApi.disconnect(props.clubId);
    state.value = res;
    toasts.success(
      res.toldLive
        ? 'Disconnected. The club’s other computers stay connected.'
        : 'Disconnected here. live.axti.me couldn’t be told: remove this computer on the club’s admin page there.',
    );
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}

/** @type {ReturnType<typeof setInterval> | undefined} */
let poll;
onMounted(() => {
  load();
  // While a link is under way, the server does the waiting; this only shows its progress.
  poll = setInterval(() => {
    now.value = Date.now();
    if (linkActive(link.value) && document.visibilityState === 'visible') load();
  }, POLL_MS);
});
onBeforeUnmount(() => clearInterval(poll));
</script>

<template>
  <section v-if="state && state.enabled" id="live" class="card stack live-connect" aria-labelledby="live-connect-title" data-testid="live-connect">
    <h2 id="live-connect-title">{{ setup ? 'Put your results online' : 'Live results online' }}</h2>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>

    <template v-if="state.hasKey">
      <p role="status" data-testid="live-connected">
        <template v-if="state.club">
          Connected to <strong>{{ state.club.name }}</strong> on {{ state.server }}<template v-if="state.club.url"> (<a :href="state.club.url" target="_blank" rel="noopener noreferrer">{{ state.club.url }}</a>)</template>.
        </template>
        <template v-else>A club key is saved.</template>
      </p>
      <p class="muted">
        Events you publish from their event page show their results online.
        <template v-if="state.install">This computer is “{{ state.install.name }}” on the club’s list on live.axti.me.</template>
      </p>
      <p v-if="result" role="status" data-testid="live-key-result">{{ result }}</p>
      <div class="row">
        <button class="btn" type="button" :disabled="busy" @click="test">Check the connection</button>
        <button class="btn btn-danger" type="button" :disabled="busy" data-testid="live-disconnect" @click="disconnect">Disconnect</button>
      </div>
    </template>

    <template v-else-if="pairing && linkActive(pairing)">
      <p>Approve this computer on live.axti.me with the code:</p>
      <p class="code mono" data-testid="live-code">{{ pairing.code }}</p>
      <div class="pair">
        <!-- The SVG is made here from live's own link, so v-html is safe. -->
        <div v-if="qr" class="qr" aria-hidden="true" v-html="qr" />
        <div class="stack">
          <p v-if="pairing.url">
            <a class="btn btn-primary" :href="pairing.url" target="_blank" rel="noopener noreferrer" data-testid="live-continue">Continue on live.axti.me</a>
          </p>
          <p class="muted">Or point a phone’s camera at the code to finish there. You can close this page: RM keeps waiting for the approval.</p>
        </div>
      </div>
      <p role="status" data-testid="live-link-status">{{ linkStatusText(pairing, now) }}</p>
      <div class="row">
        <button class="btn" type="button" :disabled="busy" @click="act(() => syncApi.cancelLink(clubId))">Cancel</button>
      </div>
    </template>

    <template v-else-if="link && link.kind === 'code' && link.status === 'waiting'">
      <p role="status" data-testid="live-link-status">{{ linkStatusText(link, now) }}</p>
      <div class="row">
        <button class="btn" type="button" :disabled="busy" @click="act(() => syncApi.cancelLink(clubId))">Cancel</button>
      </div>
    </template>

    <template v-else>
      <p class="muted">
        Family and members follow the results from anywhere, live, at your club’s page on
        live.axti.me. Free. RM works the same without it, and nothing is sent until an event is
        published.
      </p>
      <p v-if="link" class="alert" role="alert" data-testid="live-link-status">{{ linkStatusText(link, now) }}</p>
      <p v-if="offline" class="muted" data-testid="live-offline">
        On a phone with data, sign up and add the club at live.axti.me, make a connect code on the
        club’s admin page there, and type it in below.
      </p>
      <div class="row">
        <button class="btn btn-primary" type="button" :disabled="busy" data-testid="live-start" @click="connect">
          {{ link ? 'Start again' : setup ? 'Continue on live.axti.me' : 'Connect to live.axti.me' }}
        </button>
        <button v-if="!showCode" class="btn" type="button" @click="showCode = true">I have a code from live</button>
        <button v-if="setup" class="btn" type="button" data-testid="live-not-now" @click="emit('dismiss')">Not now</button>
      </div>
      <form v-if="showCode" class="form" novalidate data-testid="live-code-form" @submit.prevent="sendCode">
        <div class="field">
          <label for="live-connect-code">Connect code</label>
          <input id="live-connect-code" v-model="connectCode" class="mono" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX" />
        </div>
        <p v-if="codeError" class="alert" role="alert">{{ codeError }}</p>
        <div class="form-actions">
          <button class="btn" type="submit" :disabled="busy || connectCode.trim() === ''">Use the code</button>
        </div>
      </form>
    </template>

    <!-- Saving a key also ends a link under way (the server cancels it), but hide the form
         meanwhile so the choice isn't made by accident. -->
    <details v-if="!setup && !linkActive(link)" class="advanced">
      <summary>Advanced: paste a club key</summary>
      <form class="form" novalidate data-testid="live-key" @submit.prevent="saveKey(key.trim())">
        <p class="muted">For a test server, or a key made by hand on live.axti.me.</p>
        <p v-if="keyError" class="alert" role="alert">{{ keyError }}</p>
        <div class="field">
          <label for="live-key">{{ state.hasKey ? 'New club key' : 'Club key' }}</label>
          <input id="live-key" v-model="key" type="password" autocomplete="off" spellcheck="false" />
        </div>
        <p v-if="result && !state.hasKey" role="status">{{ result }}</p>
        <div class="form-actions">
          <button class="btn" type="submit" :disabled="busy || key.trim() === ''">Save key</button>
          <button v-if="state.hasKey" class="btn" type="button" :disabled="busy" @click="saveKey(null)">Remove the key</button>
        </div>
      </form>
    </details>
  </section>
  <section v-else-if="loadFailed" class="card stack" data-testid="live-connect">
    <h2>{{ setup ? 'Put your results online' : 'Live results online' }}</h2>
    <p class="alert" role="alert">{{ error }}</p>
    <p><button class="btn" type="button" @click="load">Try again</button></p>
  </section>
  <section v-else-if="state && !setup" class="card stack" data-testid="live-connect">
    <h2>Live results online</h2>
    <p class="muted">Live results are turned off on this computer (<span class="mono">liveEnabled</span> in its settings file).</p>
  </section>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-1);
}
.field label {
  font-weight: 600;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.code {
  font-size: var(--font-size-5);
  font-weight: 700;
  letter-spacing: 0.1em;
  margin: 0;
}
.pair {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.qr :deep(svg) {
  width: 10rem;
  height: 10rem;
}
.advanced summary {
  cursor: pointer;
}
</style>
