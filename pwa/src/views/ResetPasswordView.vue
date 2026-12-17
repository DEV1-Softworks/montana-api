<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { MIN_PASSWORD_LENGTH, newPasswordErrors } from '@/lib/password'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const route = useRoute()

// The emailed link carries these after the #, which is never sent to a
// server: "#token=…&email=…" (App\Notifications\ResetPassword). The router
// has already decoded it, so URLSearchParams would turn a + in the email
// into a space.
const link = computed(() => {
  const [, token, email] = /^#token=([^&]+)&email=(.+)$/.exec(route.hash) ?? []

  return token && email ? { token, email } : null
})

const form = reactive({ password: '', passwordConfirmation: '' })
const fieldErrors = ref<Record<string, string>>({})
const formError = ref('')
/** The API turned the link down: already used, too old or incomplete. */
const linkRejected = ref(false)
const submitting = ref(false)
const done = ref(false)

// Opening another link in the same tab only changes the part after the #.
watch(link, () => {
  fieldErrors.value = {}
  formError.value = ''
  linkRejected.value = false
  done.value = false
})

/** API field names that differ from the form's. */
const API_FIELDS = { c_password: 'passwordConfirmation' }

async function submit(): Promise<void> {
  formError.value = ''

  if (submitting.value || !link.value) {
    return
  }

  fieldErrors.value = newPasswordErrors(form.password, form.passwordConfirmation)

  if (Object.keys(fieldErrors.value).length > 0) {
    return
  }

  submitting.value = true

  try {
    await auth.resetPassword({ ...link.value, ...form })
    form.password = ''
    form.passwordConfirmation = ''
    done.value = true
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) {
      const { password, passwordConfirmation } = firstFieldErrors(error, API_FIELDS)

      if (password || passwordConfirmation) {
        fieldErrors.value = {
          ...(password && { password }),
          ...(passwordConfirmation && { passwordConfirmation }),
        }
      } else {
        // Nothing the user typed: the link itself is no good.
        linkRejected.value = true
      }
    } else {
      formError.value = errorMessage(error)
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <header class="stack">
      <h1 class="page__title">Elegir contraseña nueva</h1>
      <p v-if="link && !linkRejected && !done" class="page__intro">
        Para la cuenta {{ link.email }}. Cerraremos su sesión en todos los dispositivos.
      </p>
    </header>

    <template v-if="done">
      <AppAlert tone="success">
        Tu contraseña cambió y cerramos tu sesión en todos los dispositivos.
      </AppAlert>
      <!-- Someone else's account may still be signed in on this device. -->
      <AppButton v-if="auth.isAuthenticated" :to="{ name: 'home' }" block>Ir al inicio</AppButton>
      <AppButton v-else :to="{ name: 'login' }" block>Iniciar sesión</AppButton>
    </template>

    <template v-else-if="!link || linkRejected">
      <AppAlert tone="error">
        {{
          linkRejected
            ? 'Este enlace ya no sirve: venció o ya se usó.'
            : 'Este enlace está incompleto. Ábrelo otra vez desde el correo.'
        }}
      </AppAlert>
      <!-- The API may have made the change and its answer got lost on a weak signal. -->
      <p v-if="linkRejected" class="muted">
        Si ya cambiaste tu contraseña con él, inicia sesión con la nueva.
      </p>
      <AppButton :to="{ name: 'password-forgot' }" block>Pedir otro enlace</AppButton>
      <AppButton v-if="!auth.isAuthenticated" :to="{ name: 'login' }" variant="secondary" block>
        Iniciar sesión
      </AppButton>
    </template>

    <template v-else>
      <AppAlert v-if="!isOnline" tone="info">
        Necesitas conexión para cambiar tu contraseña.
      </AppAlert>

      <form class="stack" novalidate @submit.prevent="submit">
        <!-- Tells password managers which account to save the password for. -->
        <input type="text" autocomplete="username" :value="link.email" readonly hidden />
        <AppTextField
          v-model="form.password"
          label="Contraseña nueva"
          type="password"
          autocomplete="new-password"
          :hint="`Al menos ${MIN_PASSWORD_LENGTH} caracteres.`"
          required
          :error="fieldErrors.password"
        />
        <AppTextField
          v-model="form.passwordConfirmation"
          label="Confirma tu contraseña"
          type="password"
          autocomplete="new-password"
          required
          :error="fieldErrors.passwordConfirmation"
        />

        <AppAlert v-if="formError" tone="error">
          {{ formError }}
        </AppAlert>

        <AppButton type="submit" block :loading="submitting">
          {{ submitting ? 'Guardando…' : 'Cambiar contraseña' }}
        </AppButton>
      </form>
    </template>
  </section>
</template>
