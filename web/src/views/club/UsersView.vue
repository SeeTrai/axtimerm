<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { UserPlus } from '@lucide/vue';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ROLES } from '../../../../server/src/auth/permissions.js';
import { ApiError } from '../../api/client.js';
import * as usersApi from '../../api/users.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';

const route = useRoute();
const auth = useAuthStore();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();

/** @type {Record<string, string>} */
const roleNames = ROLES;
const roleOptions = Object.entries(ROLES)
  .filter(([key]) => key !== 'owner')
  .map(([value, label]) => ({ value, label }));

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/users.js').User[]>} */
const users = ref([]);

/** Ignores a slow response for a club the page has already left. */
let loadCount = 0;

async function load() {
  const count = ++loadCount;
  loading.value = true;
  error.value = '';
  users.value = [];
  try {
    await clubs.load();
    if (!club.value) return;
    const { items } = await usersApi.listUsers(club.value.id);
    if (count === loadCount) users.value = items;
  } catch (err) {
    if (count === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (count === loadCount) loading.value = false;
  }
}
onMounted(load);
watch(() => route.params.clubShort, load);

// Shared by the add and edit dialogs.
const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

/** @param {unknown} err */
function showError(err) {
  if (err instanceof ApiError && err.fields) fields.value = err.fields;
  formError.value = err instanceof Error ? err.message : String(err);
}

/** Run an API call with the busy flag and error handling; returns whether it worked. */
async function attempt(/** @type {() => Promise<void>} */ fn) {
  busy.value = true;
  formError.value = '';
  fields.value = {};
  try {
    await fn();
    return true;
  } catch (err) {
    showError(err);
    return false;
  } finally {
    busy.value = false;
  }
}

// The one place a temporary password is shown. It's never retrievable again.
const revealed = reactive({ open: false, username: '', password: '' });
/** @param {string} username @param {string} password */
function reveal(username, password) {
  Object.assign(revealed, { open: true, username, password });
}

// Add
const adding = ref(false);
const draft = reactive({
  username: '',
  displayName: '',
  email: '',
  role: 'time_keeper',
  passwordMode: 'generate',
  password: '',
});
function startAdd() {
  Object.assign(draft, {
    username: '',
    displayName: '',
    email: '',
    role: 'time_keeper',
    passwordMode: 'generate',
    password: '',
  });
  formError.value = '';
  fields.value = {};
  adding.value = true;
}
async function saveNew() {
  const target = club.value;
  if (!target) return;
  const { passwordMode, password, ...rest } = draft;
  await attempt(async () => {
    const res = await usersApi.createUser(
      target.id,
      passwordMode === 'set' ? { ...rest, password } : rest,
    );
    upsert(res.user);
    adding.value = false;
    if (res.temporaryPassword) reveal(res.user.username, res.temporaryPassword);
    else toasts.success(`Added ${res.user.username}`);
  });
}

// Edit
/** @type {import('vue').Ref<import('../../api/users.js').User | null>} */
const editing = ref(null);
const edit = reactive({ displayName: '', email: '', role: '', disabled: false });
const editOpen = computed({
  get: () => editing.value !== null,
  set: (value) => {
    if (!value) editing.value = null;
  },
});
const editingSelf = computed(() => editing.value?.id === auth.me.user?.id);
/** @param {import('../../api/users.js').User} user */
function startEdit(user) {
  editing.value = user;
  Object.assign(edit, {
    displayName: user.displayName ?? '',
    email: user.email ?? '',
    role: user.role,
    disabled: user.disabled,
  });
  formError.value = '';
  fields.value = {};
}
async function saveEdit() {
  const user = editing.value;
  if (!user) return;
  await attempt(async () => {
    const res = await usersApi.updateUser(user.id, editingSelf.value ? {
      displayName: edit.displayName,
      email: edit.email,
    } : { ...edit });
    replace(res.user);
    editing.value = null;
    toasts.success(`Saved ${res.user.username}`);
  });
}

/** @param {import('../../api/users.js').User} user */
function replace(user) {
  users.value = users.value.map((u) => (u.id === user.id ? user : u));
}

/**
 * Add or replace by id. A list load that finishes after an add may already contain the new user,
 * so never append blindly.
 * @param {import('../../api/users.js').User} user
 */
function upsert(user) {
  users.value = [...users.value.filter((u) => u.id !== user.id), user].sort((a, b) =>
    a.username.localeCompare(b.username),
  );
}

// Reset password and delete both ask first.
/** @param {import('../../api/users.js').User} user */
async function resetUserPassword(user) {
  const ok = await confirm.ask({
    title: 'Reset password?',
    message: `${user.username} will be logged out everywhere and get a temporary password to replace at the next login.`,
    confirmLabel: 'Reset password',
  });
  if (!ok) return;
  try {
    const { temporaryPassword } = await usersApi.resetPassword(user.id);
    // Only this flag: the row may have been edited while the reset was running.
    users.value = users.value.map((u) =>
      u.id === user.id ? { ...u, mustChangePassword: true } : u,
    );
    reveal(user.username, temporaryPassword);
  } catch (err) {
    toasts.error(err);
  }
}

/** @param {import('../../api/users.js').User} user */
async function removeUser(user) {
  const ok = await confirm.ask({
    title: 'Delete user?',
    message: `${user.username} will no longer be able to log in. This can’t be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  try {
    await usersApi.deleteUser(user.id);
    users.value = users.value.filter((u) => u.id !== user.id);
    toasts.success(`Deleted ${user.username}`);
  } catch (err) {
    toasts.error(err);
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Users">
      <template #description>
        Logins for this club. Each role sees only its own screens.
        <RouterLink to="/help/roles">Roles explained</RouterLink>
      </template>
      <template v-if="club" #actions>
        <button class="btn btn-primary" type="button" :disabled="loading" @click="startAdd">
          <UserPlus :size="18" aria-hidden="true" /> Add user
        </button>
      </template>
    </PageHeader>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!club" title="No club here" text="There is no club with this address." />
    <EmptyState
      v-else-if="users.length === 0"
      title="No users yet"
      text="Add logins for the people who run your events."
    />

    <table v-else class="users" data-testid="users">
      <thead>
        <tr>
          <th scope="col">Username</th>
          <th scope="col">Name</th>
          <th scope="col">Role</th>
          <th scope="col">Status</th>
          <th scope="col"><span class="visually-hidden">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="user in users" :key="user.id" :data-username="user.username">
          <td class="mono">{{ user.username }}</td>
          <td>{{ user.displayName }}</td>
          <td><span class="badge" :data-role="user.role">{{ roleNames[user.role] ?? user.role }}</span></td>
          <td>
            <span v-if="user.disabled" class="status status-off">Disabled</span>
            <span v-else-if="user.mustChangePassword" class="status">Temporary password</span>
            <span v-else class="status status-ok">Active</span>
          </td>
          <td class="actions-cell">
            <div class="actions">
            <button class="btn-link" type="button" @click="startEdit(user)">Edit</button>
            <template v-if="user.id !== auth.me.user?.id">
              <button class="btn-link" type="button" @click="resetUserPassword(user)">
                Reset password
              </button>
              <button class="btn-link danger" type="button" @click="removeUser(user)">
                Delete
              </button>
            </template>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <AppDialog v-model:open="adding" title="Add user">
      <form class="form" novalidate @submit.prevent="saveNew">
        <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
        <FormField v-model="draft.username" label="Username" :error="fields.username" required />
        <FormField v-model="draft.displayName" label="Name" :error="fields.displayName" />
        <FormField
          v-model="draft.email"
          label="Email (optional)"
          type="email"
          :error="fields.email"
        />
        <SelectField v-model="draft.role" label="Role" :options="roleOptions" :error="fields.role" />
        <fieldset class="choice">
          <legend>Password</legend>
          <label>
            <input v-model="draft.passwordMode" type="radio" value="generate" />
            Make a temporary password (they choose their own at first login)
          </label>
          <label>
            <input v-model="draft.passwordMode" type="radio" value="set" />
            Set a password now
          </label>
        </fieldset>
        <FormField
          v-if="draft.passwordMode === 'set'"
          v-model="draft.password"
          label="New user’s password"
          type="password"
          autocomplete="new-password"
          hint="At least 10 characters"
          :error="fields.password"
        />
        <div class="form-actions">
          <button class="btn" type="button" @click="adding = false">Cancel</button>
          <button class="btn btn-primary" type="submit" :disabled="busy">Add user</button>
        </div>
      </form>
    </AppDialog>

    <AppDialog v-model:open="editOpen" :title="`Edit ${editing?.username ?? ''}`">
      <form class="form" novalidate @submit.prevent="saveEdit">
        <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
        <FormField v-model="edit.displayName" label="Name" :error="fields.displayName" />
        <FormField
          v-model="edit.email"
          label="Email (optional)"
          type="email"
          :error="fields.email"
        />
        <SelectField
          v-model="edit.role"
          label="Role"
          :options="roleOptions"
          :disabled="editingSelf"
          :hint="editingSelf ? 'You can’t change your own role' : ''"
          :error="fields.role"
        />
        <label class="check">
          <input v-model="edit.disabled" type="checkbox" :disabled="editingSelf" />
          Disabled (can’t log in)
        </label>
        <div class="form-actions">
          <button class="btn" type="button" @click="editing = null">Cancel</button>
          <button class="btn btn-primary" type="submit" :disabled="busy">Save</button>
        </div>
      </form>
    </AppDialog>

    <AppDialog v-model:open="revealed.open" title="Temporary password">
      <div class="stack">
        <p>
          Give this to <strong>{{ revealed.username }}</strong>. It is shown only once; they will
          choose their own password when they log in.
        </p>
        <p class="temp-password mono" data-testid="temporary-password">{{ revealed.password }}</p>
        <div class="form-actions">
          <button class="btn btn-primary" type="button" @click="revealed.open = false">Done</button>
        </div>
      </div>
    </AppDialog>
  </section>
</template>

<style scoped>
.users {
  width: 100%;
  border-collapse: collapse;
}
.users th,
.users td {
  padding: var(--space-2) var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: middle;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  justify-content: flex-end;
}
.badge {
  display: inline-block;
  padding: 0 var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
  font-size: var(--font-size-1);
  white-space: nowrap;
}
.badge[data-role='club_admin'],
.badge[data-role='event_admin'] {
  border-color: var(--color-accent);
  color: var(--color-accent);
}
.status {
  font-size: var(--font-size-1);
  color: var(--color-warn);
}
.status-ok {
  color: var(--color-ok);
}
.status-off {
  color: var(--color-text-muted);
}
.danger {
  color: var(--color-danger);
}
.choice {
  display: grid;
  gap: var(--space-2);
  border: 0;
  padding: 0;
  margin: 0;
}
.choice legend {
  font-weight: 600;
  margin-bottom: var(--space-1);
}
.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.temp-password {
  font-size: var(--font-size-4);
  letter-spacing: 0.05em;
  user-select: all;
}
/* Phones: stack each user as a block instead of a wide table. */
@media (max-width: 40rem) {
  .users thead {
    display: none;
  }
  .users tr {
    display: grid;
    grid-template-columns: 1fr auto;
    padding: var(--space-2) 0;
    border-bottom: var(--border-width) solid var(--color-border);
  }
  .users td {
    border: 0;
    padding: var(--space-1) 0;
  }
  .actions-cell {
    grid-column: 1 / -1;
  }
  .actions {
    justify-content: flex-start;
  }
}
</style>
