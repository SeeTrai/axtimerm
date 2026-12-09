<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import AuthCard from '../../components/AuthCard.vue';
import FormField from '../../components/FormField.vue';
import { safeNext } from '../../router.js';
import { useAuthStore } from '../../stores/auth.js';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const form = reactive({ currentPassword: '', newPassword: '', confirm: '' });
const busy = ref(false);
const done = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

async function submit() {
  error.value = '';
  fields.value = {};
  if (form.newPassword !== form.confirm) {
    fields.value.confirm = 'The passwords don’t match';
    return;
  }
  busy.value = true;
  try {
    await auth.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
    done.value = true;
    if (route.query.next) router.replace(safeNext(route.query.next));
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    else error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthCard title="Change password">
    <p v-if="auth.me.user?.mustChangePassword" class="muted">
      You’re using a temporary password. Choose a new one to continue.
    </p>
    <p v-if="done" role="status">Password changed. You’ve been logged out on other devices.</p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <form class="form" novalidate @submit.prevent="submit">
      <FormField
        v-model="form.currentPassword"
        label="Current password"
        type="password"
        autocomplete="current-password"
        :error="fields.currentPassword"
        required
      />
      <FormField
        v-model="form.newPassword"
        label="New password"
        type="password"
        autocomplete="new-password"
        hint="At least 10 characters"
        :error="fields.newPassword"
        required
      />
      <FormField
        v-model="form.confirm"
        label="New password again"
        type="password"
        autocomplete="new-password"
        :error="fields.confirm"
        required
      />
      <div class="form-actions">
        <button class="btn btn-primary" type="submit" :disabled="busy">Change password</button>
      </div>
    </form>
  </AuthCard>
</template>
