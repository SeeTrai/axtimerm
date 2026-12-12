<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Event worker login (phase-03 P3.7, rm's event login): pick the role and enter its PIN, or scan
     the role's QR card, whose link carries both after `#` and logs in at once. -->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as workersApi from '../../api/workers.js';
import AuthCard from '../../components/AuthCard.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import SelectField from '../../components/SelectField.vue';
import { safeNext } from '../../router.js';
import { useAuthStore } from '../../stores/auth.js';
import { ROLE_HOME, readPinHash } from '../../workers.js';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const eventId = Number(route.params.id);

const loading = ref(true);
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<{ role: string, roleName: string }[]>} */
const roles = ref([]);
const form = reactive({ role: '', pin: '' });
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const roleOptions = computed(() => [
  { value: '', label: 'Choose your role' },
  ...roles.value.map((r) => ({ value: r.role, label: r.roleName })),
]);

async function submit() {
  if (!form.role) {
    fields.value = { role: 'Choose your role' };
    return;
  }
  busy.value = true;
  error.value = '';
  fields.value = {};
  try {
    await auth.workerLogin(eventId, { role: form.role, pin: form.pin });
    const base = `/c/${route.params.clubShort}/events/${eventId}`;
    // Signing in again from the "sign-in ends soon" banner returns to the same screen. Only
    // within this event: another event's screen would refuse this role.
    // Only within this event, and only a screen the chosen role may open: someone else may pick
    // the phone up with another role's PIN.
    const next = safeNext(route.query.next);
    if (next.startsWith(`${base}/`)) {
      const permission = /** @type {any} */ (router.resolve(next).meta.permission);
      if (!permission || auth.can(permission, { eventId })) {
        router.replace(next);
        return;
      }
    }
    const home = ROLE_HOME[/** @type {keyof typeof ROLE_HOME} */ (form.role)];
    router.replace(home ? `${base}/${home}` : base);
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    else error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  // A QR card's link: take the role and PIN, then drop them from the address bar and history.
  const fromCard = readPinHash(window.location.hash);
  if (window.location.hash) {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }
  try {
    const [{ event: found }, list] = await Promise.all([
      eventsApi.getEvent(eventId),
      workersApi.workerRoles(eventId),
    ]);
    event.value = found;
    roles.value = list.items;
    // Signing in again after "your sign-in ends soon": the same role, if it still has a PIN.
    const again = typeof route.query.role === 'string' ? route.query.role : '';
    if (again && roles.value.some((r) => r.role === again)) form.role = again;
    if (fromCard.role) form.role = fromCard.role;
    if (fromCard.pin) form.pin = fromCard.pin;
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    loading.value = false;
  }
  if (event.value && fromCard.role && fromCard.pin) await submit();
});
</script>

<template>
  <section v-if="loading || !event" class="stack">
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else title="No event here" text="This event doesn’t exist or was deleted." />
  </section>
  <AuthCard v-else title="Worker login" :subtitle="event.name">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="route.query.ended" class="alert" role="status" data-testid="sign-in-ended">
      Your sign-in ended. Enter your role’s PIN to keep going.
    </p>
    <p v-if="roles.length === 0" class="muted">No roles have a PIN for this event yet. Ask the event admin.</p>
    <form v-else class="form" novalidate @submit.prevent="submit">
      <SelectField v-model="form.role" label="Role" :options="roleOptions" :error="fields.role" />
      <FormField
        v-model="form.pin"
        label="PIN"
        type="password"
        autocomplete="one-time-code"
        :error="fields.pin"
        hint="6 digits, from your role’s card"
        required
      />
      <div class="form-actions">
        <button class="btn btn-primary" type="submit" :disabled="busy">
          {{ busy ? 'Logging in…' : 'Log in' }}
        </button>
      </div>
    </form>
    <template #after>
      <RouterLink :to="{ name: 'login' }">Log in with a username instead</RouterLink>
    </template>
  </AuthCard>
</template>
