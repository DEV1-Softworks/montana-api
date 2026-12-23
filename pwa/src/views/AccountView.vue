<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { accountHoldings, type AccountHoldings } from '@/api/auth'
import { fetchLeagues, LEAGUES_KEY, leaguesWithPendingChanges } from '@/api/leagues'
import { CURRENT_USER_KEY, fetchCurrentUser } from '@/api/profile'
import { fetchMyTeams, MY_TEAMS_KEY, teamsWithPendingChanges } from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { pendingCount, pendingEntries } from '@/lib/outbox'
import { MIN_PASSWORD_LENGTH, newPasswordErrors } from '@/lib/password'
import { useAuthStore } from '@/stores/auth'

// What the user does with their own account: its name and email, a new
// password, and deleting it. All go straight to the API and need a
// connection: a password is never left waiting on the device.
const auth = useAuthStore()

const account = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)
// What they would have to let go of first, as home lists it.
const teams = useAccountResource(MY_TEAMS_KEY, fetchMyTeams)
const leagues = useAccountResource(LEAGUES_KEY, fetchLeagues)

onMounted(() => {
  void account.load()
  void teams.load()
  void leagues.load()
})

const user = account.data

// --- Its name and email ---

const detailsForm = reactive({ name: '', email: '', currentPassword: '' })
const detailsErrors = ref<Record<string, string>>({})
const detailsError = ref('')
const saving = ref(false)
/** The email they sign in with from now on, when the last save changed it. */
const saved = ref<{ newEmail: string | null } | null>(null)

// The form starts as the account is, and follows it until they type.
watch(
  user,
  (now, before) => {
    if (!now) {
      return
    }

    if (!before || detailsForm.name.trim() === before.name) {
      detailsForm.name = now.name
    }

    if (!before || detailsForm.email.trim() === before.email) {
      detailsForm.email = now.email
    }
  },
  { immediate: true },
)

const savedText = computed(() =>
  saved.value?.newEmail
    ? `Tus datos se guardaron. Desde ahora inicias sesión con ${saved.value.newEmail}.`
    : 'Tus datos se guardaron.',
)

const emailChanges = computed(
  () => user.value !== undefined && detailsForm.email.trim() !== user.value.email,
)
const detailsChange = computed(
  () =>
    user.value !== undefined && (emailChanges.value || detailsForm.name.trim() !== user.value.name),
)

function detailsProblems(): Record<string, string> {
  const errors: Record<string, string> = {}

  if (detailsForm.name.trim() === '') {
    errors.name = 'Escribe tu nombre.'
  }

  if (!detailsForm.email.includes('@')) {
    errors.email = 'Escribe un correo electrónico válido.'
  }

  if (emailChanges.value && detailsForm.currentPassword === '') {
    errors.currentPassword = 'Escribe tu contraseña actual.'
  }

  return errors
}

async function saveDetails(): Promise<void> {
  detailsError.value = ''
  saved.value = null

  if (saving.value || !detailsChange.value) {
    return
  }

  detailsErrors.value = detailsProblems()

  if (Object.keys(detailsErrors.value).length > 0) {
    return
  }

  const newEmail = emailChanges.value
  saving.value = true

  try {
    const now = await auth.updateAccount({
      name: detailsForm.name.trim(),
      email: detailsForm.email.trim(),
      // Only the email asks for it.
      ...(newEmail ? { currentPassword: detailsForm.currentPassword } : {}),
    })
    detailsForm.name = now.name
    detailsForm.email = now.email
    detailsForm.currentPassword = ''
    saved.value = { newEmail: newEmail ? now.email : null }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 400) {
      detailsErrors.value = firstFieldErrors(error, { current_password: 'currentPassword' })

      if (Object.keys(detailsErrors.value).length === 0) {
        detailsError.value = errorMessage(error)
      }
    } else {
      detailsError.value = errorMessage(error)
    }
  } finally {
    saving.value = false
  }
}

// --- A new password ---

const passwordForm = reactive({ currentPassword: '', password: '', passwordConfirmation: '' })
const passwordErrors = ref<Record<string, string>>({})
const passwordError = ref('')
const changing = ref(false)
const changed = ref(false)

/** API field names that differ from the form's. */
const PASSWORD_FIELDS = { current_password: 'currentPassword', c_password: 'passwordConfirmation' }

function passwordProblems(): Record<string, string> {
  const errors = newPasswordErrors(passwordForm.password, passwordForm.passwordConfirmation)

  if (passwordForm.currentPassword === '') {
    errors.currentPassword = 'Escribe tu contraseña actual.'
  } else if (!errors.password && passwordForm.password === passwordForm.currentPassword) {
    errors.password = 'La contraseña nueva debe ser distinta de la actual.'
  }

  return errors
}

async function changePassword(): Promise<void> {
  passwordError.value = ''
  changed.value = false

  if (changing.value) {
    return
  }

  passwordErrors.value = passwordProblems()

  if (Object.keys(passwordErrors.value).length > 0) {
    return
  }

  changing.value = true

  try {
    await auth.changePassword({ ...passwordForm })
    passwordForm.currentPassword = ''
    passwordForm.password = ''
    passwordForm.passwordConfirmation = ''
    changed.value = true
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 400) {
      passwordErrors.value = firstFieldErrors(error, PASSWORD_FIELDS)

      if (Object.keys(passwordErrors.value).length === 0) {
        passwordError.value = errorMessage(error)
      }
    } else {
      passwordError.value = errorMessage(error)
    }
  } finally {
    changing.value = false
  }
}

// --- Deleting the account ---

/** What the API said they still run, when it refused for that. */
const refusedFor = ref<AccountHoldings | null>(null)

/**
 * The teams they captain and the leagues they are responsible for, which
 * have to go first. As this device knows them, with the changes still to
 * be sent, until the API says: its word is the one that counts.
 */
const holdings = computed<AccountHoldings>(() => {
  if (refusedFor.value) {
    return refusedFor.value
  }

  const myId = user.value?.id

  return {
    teams: teamsWithPendingChanges(teams.data.value ?? [], pendingEntries.value),
    leagues: leaguesWithPendingChanges(leagues.data.value ?? [], pendingEntries.value).flatMap(
      (league) =>
        league.id !== undefined && myId !== undefined && league.responsible_user_id === myId
          ? [{ id: league.id, league_name: league.league_name }]
          : [],
    ),
  }
})
const hasHoldings = computed(
  () => holdings.value.teams.length > 0 || holdings.value.leagues.length > 0,
)
const whatGoesFirst = computed(() => {
  const { teams: captained, leagues: led } = holdings.value

  if (captained.length > 0 && led.length > 0) {
    return 'cede o elimina los equipos que capitaneas y elimina las ligas de las que eres responsable'
  }

  return captained.length > 0
    ? 'cede o elimina los equipos que capitaneas'
    : 'elimina las ligas de las que eres responsable'
})
const pendingText = computed(() =>
  pendingCount.value === 1 ? '1 cambio' : `${pendingCount.value} cambios`,
)

const confirming = ref(false)
const password = ref('')
const deleteFieldError = ref('')
const deleteError = ref('')
const deleting = ref(false)

function cancelDeleting(): void {
  confirming.value = false
  password.value = ''
  deleteFieldError.value = ''
  deleteError.value = ''
}

async function deleteAccount(): Promise<void> {
  deleteError.value = ''
  deleteFieldError.value = ''

  if (deleting.value) {
    return
  }

  if (password.value === '') {
    deleteFieldError.value = 'Escribe tu contraseña.'

    return
  }

  deleting.value = true

  try {
    // Leaves this screen: the session ends with the account (see App).
    await auth.deleteAccount(password.value)
  } catch (error) {
    const kept = accountHoldings(error)

    if (kept) {
      refusedFor.value = kept
      cancelDeleting()
    } else if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 400) {
      deleteFieldError.value = firstFieldErrors(error).password ?? errorMessage(error)
    } else {
      deleteError.value = errorMessage(error)
    }
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="{ name: 'home' }" class="back-link">‹ Inicio</RouterLink>

    <header class="stack">
      <h1 class="page__title">Tu cuenta</h1>
      <p v-if="user" class="page__intro account__email">{{ user.email }}</p>
    </header>

    <AppAlert v-if="!isOnline" tone="info">
      Necesitas conexión para hacer cambios en tu cuenta.
    </AppAlert>

    <section class="card" aria-labelledby="details-title">
      <h2 id="details-title" class="card__title">Tus datos</h2>
      <AppAlert v-if="saved" tone="success" class="account__saved">{{ savedText }}</AppAlert>

      <form v-if="user" class="stack" novalidate @submit.prevent="saveDetails">
        <AppTextField
          v-model="detailsForm.name"
          label="Nombre"
          autocomplete="name"
          required
          :error="detailsErrors.name"
        />
        <AppTextField
          v-model="detailsForm.email"
          label="Correo electrónico"
          type="email"
          inputmode="email"
          autocomplete="email"
          hint="Es con el que inicias sesión y donde recuperas tu contraseña."
          required
          :error="detailsErrors.email"
        />
        <AppTextField
          v-if="emailChanges"
          v-model="detailsForm.currentPassword"
          label="Contraseña actual"
          type="password"
          autocomplete="current-password"
          hint="Para cambiar tu correo, confirma que eres tú."
          required
          :error="detailsErrors.currentPassword"
        />

        <AppAlert v-if="detailsError" tone="error">{{ detailsError }}</AppAlert>

        <AppButton type="submit" block :loading="saving" :disabled="!detailsChange">
          {{ saving ? 'Guardando…' : 'Guardar cambios' }}
        </AppButton>
      </form>
      <AppAlert v-else-if="account.error.value" tone="error">
        {{ errorMessage(account.error.value) }}
      </AppAlert>
      <p v-else class="muted">Cargando tus datos…</p>
    </section>

    <section class="card" aria-labelledby="password-title">
      <h2 id="password-title" class="card__title">Cambiar contraseña</h2>
      <AppAlert v-if="changed" tone="success">
        Tu contraseña cambió. Cerramos tu sesión en tus otros dispositivos.
      </AppAlert>

      <form class="stack" novalidate @submit.prevent="changePassword">
        <!-- Tells password managers which account to save the password for. -->
        <input
          v-if="user"
          type="text"
          autocomplete="username"
          :value="user.email"
          readonly
          hidden
        />
        <AppTextField
          v-model="passwordForm.currentPassword"
          label="Contraseña actual"
          type="password"
          autocomplete="current-password"
          required
          :error="passwordErrors.currentPassword"
        />
        <AppTextField
          v-model="passwordForm.password"
          label="Contraseña nueva"
          type="password"
          autocomplete="new-password"
          :hint="`Al menos ${MIN_PASSWORD_LENGTH} caracteres.`"
          required
          :error="passwordErrors.password"
        />
        <AppTextField
          v-model="passwordForm.passwordConfirmation"
          label="Confirma la contraseña nueva"
          type="password"
          autocomplete="new-password"
          required
          :error="passwordErrors.passwordConfirmation"
        />

        <AppAlert v-if="passwordError" tone="error">{{ passwordError }}</AppAlert>

        <AppButton type="submit" block :loading="changing">
          {{ changing ? 'Guardando…' : 'Cambiar contraseña' }}
        </AppButton>
      </form>

      <RouterLink :to="{ name: 'password-forgot' }">¿Olvidaste tu contraseña actual?</RouterLink>
    </section>

    <section class="card" aria-labelledby="delete-title">
      <h2 id="delete-title" class="card__title">Eliminar cuenta</h2>
      <p>
        Se borran tu perfil, tu lugar en los equipos en los que juegas y lo que te anotaron en los
        partidos. No se puede deshacer.
      </p>

      <template v-if="hasHoldings">
        <AppAlert tone="warning">
          Antes {{ whatGoesFirst }}: también son de quienes participan.
        </AppAlert>
        <ul class="list">
          <li v-for="team in holdings.teams" :key="`team-${team.id}`">
            <RouterLink :to="{ name: 'team', params: { id: team.id } }" class="list__link">
              <span class="holding">
                <strong>{{ team.team_name }}</strong>
                <span class="muted">Equipo</span>
              </span>
            </RouterLink>
          </li>
          <li v-for="league in holdings.leagues" :key="`league-${league.id}`">
            <RouterLink :to="{ name: 'league', params: { id: league.id } }" class="list__link">
              <span class="holding">
                <strong>{{ league.league_name }}</strong>
                <span class="muted">Liga</span>
              </span>
            </RouterLink>
          </li>
        </ul>
      </template>

      <!-- Changes still to be sent would be lost, and may be what lets the account go. -->
      <AppAlert v-else-if="pendingCount > 0" tone="warning">
        Tienes {{ pendingText }} sin enviar. Espera a que se envíen para eliminar tu cuenta.
      </AppAlert>

      <AppButton v-else-if="!confirming" variant="secondary" block @click="confirming = true">
        Eliminar mi cuenta
      </AppButton>

      <form v-else class="stack" novalidate @submit.prevent="deleteAccount">
        <p>¿Eliminar tu cuenta? Escribe tu contraseña para confirmar.</p>
        <input
          v-if="user"
          type="text"
          autocomplete="username"
          :value="user.email"
          readonly
          hidden
        />
        <AppTextField
          v-model="password"
          label="Contraseña"
          type="password"
          autocomplete="current-password"
          required
          :error="deleteFieldError"
        />

        <AppAlert v-if="deleteError" tone="error">{{ deleteError }}</AppAlert>

        <AppButton type="submit" block :loading="deleting">
          {{ deleting ? 'Eliminando…' : 'Sí, eliminar mi cuenta' }}
        </AppButton>
        <AppButton variant="secondary" block @click="cancelDeleting">Cancelar</AppButton>
      </form>
    </section>
  </section>
</template>

<style scoped>
/* An email is one long word: it breaks where it has to. */
.account__saved,
.account__email {
  overflow-wrap: anywhere;
}

.holding {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
