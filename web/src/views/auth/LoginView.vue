<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import FormField from '../../components/FormField.vue';
import { safeNext } from '../../router.js';
import { useAuthStore } from '../../stores/auth.js';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const form = reactive({ username: '', password: '', clubShort: '' });
const needsClub = ref(false);
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

async function submit() {
  busy.value = true;
  error.value = '';
  fields.value = {};
  try {
    await auth.login({
      username: form.username,
      password: form.password,
      ...(needsClub.value ? { clubShort: form.clubShort } : {}),
    });
    router.replace(safeNext(route.query.next));
  } catch (err) {
    if (err instanceof ApiError && err.fields?.clubShort) needsClub.value = true;
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    else error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack login">
    <h1>Log in</h1>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <form class="form" novalidate @submit.prevent="submit">
      <FormField
        v-model="form.username"
        label="Username"
        autocomplete="username"
        :error="fields.username"
        required
      />
      <FormField
        v-model="form.password"
        label="Password"
        type="password"
        autocomplete="current-password"
        :error="fields.password"
        required
      />
      <FormField
        v-if="needsClub"
        v-model="form.clubShort"
        label="Club short name"
        :error="fields.clubShort"
        required
      />
      <div class="form-actions">
        <button class="btn btn-primary" type="submit" :disabled="busy">
          {{ busy ? 'Logging in…' : 'Log in' }}
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.login {
  max-width: 28rem;
  margin-inline: auto;
}
</style>
