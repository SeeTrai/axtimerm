<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- MotorsportReg (phase-11 P11.1): off until a club admin turns it on with the club's MSR admin
     login and organization id. The password is only ever sent to RM, never shown again. Turning
     it off forgets the login, and nothing about MSR shows anywhere else.
     Paused (2026-12-09): until it is checked against MSR's current API the server says
     `enabled: false`, and the card shows greyed out with a note. -->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { ApiError } from '../api/client.js';
import * as msrApi from '../api/msr.js';
import { formatEventDate } from '../eventForm.js';
import { useToastsStore } from '../stores/toasts.js';
import FormField from './FormField.vue';

const props = defineProps({
  clubId: { type: Number, required: true },
});

const toasts = useToastsStore();
/** @type {import('vue').Ref<import('../api/msr.js').MsrStatus | null>} */
const status = ref(null);
// Paused unless the server says otherwise (msrEnabled in its config).
const enabled = ref(false);
const editing = ref(false);
const username = ref('');
const password = ref('');
const organizationId = ref('');
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fieldErrors = ref({});
const result = ref('');

const on = computed(() => status.value?.on === true);
// The saved password can be kept unless it can't be read here (a backup from another computer).
const canKeepPassword = computed(() => on.value && status.value?.passwordReadable === true);

onMounted(async () => {
  try {
    const res = await msrApi.getMsr(props.clubId);
    status.value = res.msr;
    enabled.value = res.enabled === true;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
});

function edit() {
  username.value = status.value?.username ?? '';
  organizationId.value = status.value?.organizationId ?? '';
  password.value = '';
  fieldErrors.value = {};
  error.value = '';
  result.value = '';
  editing.value = true;
}

async function save() {
  busy.value = true;
  error.value = '';
  fieldErrors.value = {};
  try {
    const res = await msrApi.saveMsr(props.clubId, {
      username: username.value.trim(),
      password: password.value === '' && canKeepPassword.value ? null : password.value,
      organizationId: organizationId.value.trim(),
    });
    status.value = res.msr;
    editing.value = false;
    password.value = '';
    toasts.success('MotorsportReg login saved');
    await test();
  } catch (err) {
    if (err instanceof ApiError && err.fields) fieldErrors.value = err.fields;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function test() {
  busy.value = true;
  result.value = '';
  try {
    const res = await msrApi.testMsr(props.clubId);
    if (!res.ok) {
      result.value = res.message;
    } else if (res.next) {
      const when = res.next.start ? ` on ${formatEventDate(res.next.start)}` : '';
      result.value = `Signed in. MotorsportReg lists ${res.events} ${res.events === 1 ? 'event' : 'events'}; the next is ${res.next.name}${when}.`;
    } else if (res.events > 0) {
      result.value = `Signed in. MotorsportReg lists ${res.events} ${res.events === 1 ? 'event' : 'events'}, none still to come.`;
    } else {
      result.value = 'Signed in. MotorsportReg lists no events for this organization yet.';
    }
  } catch (err) {
    result.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function turnOff() {
  busy.value = true;
  error.value = '';
  result.value = '';
  try {
    status.value = (await msrApi.turnOffMsr(props.clubId)).msr;
    editing.value = false;
    toasts.success('MotorsportReg turned off');
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form
    class="form card"
    :class="{ 'msr-paused': status && !enabled }"
    novalidate
    data-testid="msr"
    @submit.prevent="save"
  >
    <h2>MotorsportReg</h2>
    <p v-if="status && !enabled" class="msr-note" role="note" data-testid="msr-paused">
      Not available yet. The MotorsportReg integration is pending verification against
      MotorsportReg's current API, so it is turned off for now. Import registrations and members
      from a CSV file instead.
    </p>
    <p class="muted">
      If the club takes registrations on MotorsportReg, RM can bring them in over the internet
      instead of a CSV file. It needs a MotorsportReg admin login for the club's organization. Off
      unless you turn it on.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <template v-if="status && !editing">
      <p v-if="!on" role="status">Off.</p>
      <template v-else>
        <dl class="msr-login">
          <dt>Login</dt>
          <dd>{{ status.username }}</dd>
          <dt>Organization id</dt>
          <dd class="msr-org">{{ status.organizationId }}</dd>
        </dl>
        <p v-if="status.keyProblem" class="alert" role="alert">{{ status.keyProblem }}</p>
        <p v-else-if="!status.passwordReadable" class="alert" role="alert">
          The saved password can't be read on this computer (the data came from another one).
          Enter it again.
        </p>
      </template>
      <p v-if="result" role="status" data-testid="msr-result">{{ result }}</p>
      <div class="form-actions">
        <button v-if="!on" class="btn btn-primary" type="button" :disabled="busy || !enabled" @click="edit">Turn on</button>
        <template v-else>
          <button class="btn" type="button" :disabled="busy || !enabled" @click="edit">Change login</button>
          <button class="btn" type="button" :disabled="busy || !enabled || !status.passwordReadable" @click="test">Check the login</button>
          <button class="btn" type="button" :disabled="busy || !enabled" @click="turnOff">Turn off</button>
        </template>
      </div>
    </template>
    <template v-else-if="editing">
      <FormField v-model="username" label="Username (email)" autocomplete="off" :error="fieldErrors.username" />
      <FormField
        v-model="password"
        label="Password"
        type="password"
        autocomplete="new-password"
        :error="fieldErrors.password"
        :hint="canKeepPassword ? 'Leave empty to keep the saved one.' : ''"
      />
      <FormField
        v-model="organizationId"
        label="Organization id"
        autocomplete="off"
        :error="fieldErrors.organizationId"
        hint="Letters, digits and dashes, from the organization's settings on MotorsportReg."
      />
      <div class="form-actions">
        <button class="btn btn-primary" type="submit" :disabled="busy">Save and check</button>
        <button class="btn" type="button" :disabled="busy" @click="editing = false">Cancel</button>
      </div>
    </template>
  </form>
</template>

<style scoped>
.msr-paused > :not(h2, .msr-note) {
  opacity: 0.55;
}
.msr-note {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.msr-login {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  margin: 0;
}
.msr-login dt {
  font-weight: 600;
}
.msr-org {
  overflow-wrap: anywhere;
}
</style>
