<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- First-run setup: the club and the owner account. A USB live backup plugged in is offered
     first (P12.5): on a computer brought in to replace one that failed, restoring it carries on
     where the other stopped. -->
<script setup>
import { RotateCcw, Usb } from '@lucide/vue';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as usbApi from '../../api/usbBackup.js';
import AuthCard from '../../components/AuthCard.vue';
import FormField from '../../components/FormField.vue';
import LiveConnectCard from '../../components/LiveConnectCard.vue';
import { useAuthStore } from '../../stores/auth.js';
import { usbBackupText } from '../../usbBackup.js';

const auth = useAuthStore();
const router = useRouter();

const step = ref(1);
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const club = reactive({ name: '', shortName: '' });
const admin = reactive({ username: '', displayName: '', email: '', password: '', confirm: '' });
/** @type {import('vue').Ref<{ club: { id: number, name: string, shortName: string }, urls: string[] } | null>} */
const result = ref(null);
/** "Not now" on the live.axti.me offer (P10.7b): it just goes away. */
const liveDismissed = ref(false);

/** USB backups found on the drives plugged in (P12.5). */
/** @type {import('vue').Ref<{ drive: string, label: string, backup: import('../../api/usbBackup.js').UsbBackupInfo }[]>} */
const usbFound = ref([]);
const startFresh = ref(false);
/** @type {import('vue').Ref<import('../../api/usbBackup.js').UsbRestored | null>} */
const usbRestored = ref(null);

onMounted(async () => {
  try {
    usbFound.value = (await usbApi.listSetupUsbBackups()).backups;
  } catch {
    // Nothing to offer; setup goes on as usual.
  }
});

/** @param {string} drive */
async function restoreUsb(drive) {
  error.value = '';
  busy.value = true;
  try {
    usbRestored.value = await usbApi.restoreSetupUsb(drive);
    // The restored data has its accounts: sign in with one of them.
    auth.needsSetup = false;
  } catch (err) {
    error.value =
      err instanceof ApiError && err.fields?.drive
        ? err.fields.drive
        : err instanceof Error
          ? err.message
          : String(err);
  } finally {
    busy.value = false;
  }
}

// Suggest a short name from the club name until the person edits it themselves.
let shortNameEdited = false;
watch(
  () => club.name,
  (name) => {
    if (shortNameEdited) return;
    club.shortName = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 20);
  },
);
const shortName = computed({
  get: () => club.shortName,
  set: (value) => {
    shortNameEdited = true;
    club.shortName = value;
  },
});

function nextStep() {
  fields.value = {};
  if (club.name.trim().length < 2) fields.value['club.name'] = 'Enter the club name';
  if (!/^[a-z0-9-]{2,20}$/.test(club.shortName)) {
    fields.value['club.shortName'] = 'Use 2–20 lowercase letters, numbers and dashes';
  }
  if (Object.keys(fields.value).length === 0) step.value = 2;
}

async function finish() {
  error.value = '';
  fields.value = {};
  if (admin.password !== admin.confirm) {
    fields.value['admin.confirm'] = 'The passwords don’t match';
    return;
  }
  busy.value = true;
  try {
    const { confirm: _confirm, ...account } = admin;
    result.value = await auth.setup({ club: { ...club }, admin: account });
    step.value = 3;
  } catch (err) {
    if (err instanceof ApiError && err.fields) {
      fields.value = err.fields;
      if (err.fields['club.name'] || err.fields['club.shortName']) step.value = 1;
    } else {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    busy.value = false;
  }
}

function printCard() {
  window.print();
}
</script>

<template>
  <AuthCard title="Set up AXti.me RM" subtitle="Two steps, then this computer is ready for race day." wide>
    <div v-if="usbRestored" class="card stack" role="status" data-testid="setup-usb-restored">
      <h2>Restored from the USB backup</h2>
      <p>
        The {{ usbRestored.restored.app }} is on this computer now<span v-if="usbRestored.restored.clubs.length">
        ({{ usbRestored.restored.clubs.map((c) => c.name).join(', ') }})</span>. The USB drive
        carries on as this computer's live backup.
      </p>
      <p class="muted">Sign in with an account from the backup.</p>
      <div class="form-actions">
        <button class="btn btn-primary" type="button" @click="router.push('/login')">Sign in</button>
      </div>
    </div>

    <template v-else>
    <div v-if="usbFound.length && !startFresh && step === 1" class="card stack usb-offer" data-testid="setup-usb">
      <h2><Usb :size="20" aria-hidden="true" /> Found a USB backup</h2>
      <p>
        Replacing a computer that stopped? Restore the backup and carry on where it left off. Or
        start fresh to set up a new club.
      </p>
      <ul class="usb-list">
        <li v-for="f in usbFound" :key="f.drive" class="usb-item">
          <span>
            <strong>{{ f.label }}</strong><br />
            <span class="muted small">{{ usbBackupText(f.backup) }}</span>
          </span>
          <button class="btn btn-primary" type="button" :disabled="busy" @click="restoreUsb(f.drive)">
            <RotateCcw :size="16" aria-hidden="true" /> {{ busy ? 'Restoring…' : 'Restore it' }}<span class="visually-hidden"> from {{ f.label }}</span>
          </button>
        </li>
      </ul>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <div class="form-actions">
        <button class="btn" type="button" :disabled="busy" @click="startFresh = true">Start fresh instead</button>
      </div>
    </div>

    <template v-else>
    <ol class="steps" aria-label="Setup steps">
      <li :aria-current="step === 1 ? 'step' : undefined">Club</li>
      <li :aria-current="step === 2 ? 'step' : undefined">Admin account</li>
      <li :aria-current="step === 3 ? 'step' : undefined">Done</li>
    </ol>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>

    <form v-if="step === 1" class="form" novalidate @submit.prevent="nextStep">
      <FormField v-model="club.name" label="Club name" :error="fields['club.name']" required />
      <FormField
        v-model="shortName"
        label="Short name"
        hint="Used in web addresses, for example /c/bay-solo"
        :error="fields['club.shortName']"
        required
      />
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">Next</button>
      </div>
    </form>

    <form v-else-if="step === 2" class="form" novalidate @submit.prevent="finish">
      <p class="muted">
        This account can manage everything on this computer. Keep the password somewhere safe.
      </p>
      <FormField
        v-model="admin.username"
        label="Username"
        autocomplete="username"
        :error="fields['admin.username']"
        required
      />
      <FormField
        v-model="admin.displayName"
        label="Your name"
        autocomplete="name"
        :error="fields['admin.displayName']"
      />
      <FormField
        v-model="admin.email"
        label="Email (optional)"
        type="email"
        autocomplete="email"
        :error="fields['admin.email']"
      />
      <FormField
        v-model="admin.password"
        label="Password"
        type="password"
        autocomplete="new-password"
        hint="At least 10 characters"
        :error="fields['admin.password']"
        required
      />
      <FormField
        v-model="admin.confirm"
        label="Password again"
        type="password"
        autocomplete="new-password"
        :error="fields['admin.confirm']"
        required
      />
      <div class="form-actions">
        <button class="btn" type="button" @click="step = 1">Back</button>
        <button class="btn btn-primary" type="submit" :disabled="busy">
          {{ busy ? 'Setting up…' : 'Finish setup' }}
        </button>
      </div>
    </form>

    <div v-else-if="result" class="stack">
      <div class="card print-card" data-testid="setup-done">
        <h2>{{ result.club.name }} is ready</h2>
        <p>Phones and laptops on this network can open AXti.me at:</p>
        <ul class="urls">
          <li v-for="url in result.urls" :key="url" class="mono">{{ url }}</li>
        </ul>
        <p class="muted">Admin username: <span class="mono">{{ admin.username }}</span></p>
      </div>
      <LiveConnectCard
        v-if="!liveDismissed"
        class="live-offer"
        :club-id="result.club.id"
        variant="setup"
        @dismiss="liveDismissed = true"
      />
      <div class="card stack demo-offer">
        <h2>Want to look around first?</h2>
        <p class="muted">
          Add the demo club: a made-up club with members, a season of results and a live event
          you can run yourself. It sits beside {{ result.club.name }} and can be removed in one
          click.
        </p>
        <p><button class="btn" type="button" data-testid="setup-demo" @click="router.push('/demo')">Try the demo club</button></p>
      </div>
      <div class="form-actions">
        <button class="btn" type="button" @click="printCard">Print this</button>
        <button class="btn btn-primary" type="button" @click="router.push('/')">Continue</button>
      </div>
    </div>
    </template>
    </template>
  </AuthCard>
</template>

<style scoped>
.steps {
  display: flex;
  gap: var(--space-4);
  padding: 0;
  list-style: none;
  counter-reset: step;
  color: var(--color-text-muted);
}
.steps li {
  counter-increment: step;
}
.steps li::before {
  content: counter(step) '. ';
}
.steps li[aria-current='step'] {
  color: var(--color-text);
  font-weight: 700;
}
.urls {
  font-size: var(--font-size-3);
}
.usb-offer h2 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.usb-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.usb-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border);
}
.usb-item .btn {
  white-space: nowrap;
}
.small {
  font-size: var(--font-size-1);
}
@media print {
  .demo-offer,
  .live-offer,
  .steps,
  .form-actions {
    display: none;
  }
}
</style>
