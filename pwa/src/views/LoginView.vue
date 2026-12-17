<script setup lang="ts">
import { reactive, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { pendingCount } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const form = reactive({ email: '', password: '' })
const fieldErrors = ref<Record<string, string>>({})
const formError = ref('')
const submitting = ref(false)

/** Catch obvious mistakes before spending a round trip on a slow connection. */
function validate(): boolean {
  const errors: Record<string, string> = {}

  if (!form.email.includes('@')) {
    errors.email = 'Escribe un correo electrónico válido.'
  }

  if (form.password === '') {
    errors.password = 'Escribe tu contraseña.'
  }

  fieldErrors.value = errors

  return Object.keys(errors).length === 0
}

/** Only follow redirects inside the app. */
function redirectTarget(): string {
  const redirect = route.query.redirect

  return typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//')
    ? redirect
    : '/'
}

async function submit(): Promise<void> {
  formError.value = ''
  form.email = form.email.trim()

  if (submitting.value || !validate()) {
    return
  }

  submitting.value = true

  try {
    await auth.login(form.email, form.password)
    await router.replace(redirectTarget())
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      formError.value = 'Correo o contraseña incorrectos.'
    } else if (error instanceof ApiError && error.status === 400) {
      fieldErrors.value = firstFieldErrors(error)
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
      <h1 class="page__title">Iniciar sesión</h1>
      <p class="page__intro">Entra para ver tus equipos, ligas y torneos.</p>
    </header>

    <AppAlert v-if="auth.sessionExpired" tone="warning">
      Tu sesión terminó. Vuelve a iniciar sesión.
      <template v-if="pendingCount > 0">
        Usa la misma cuenta para enviar tus cambios pendientes; con otra cuenta se descartarán.
      </template>
    </AppAlert>

    <AppAlert v-if="!isOnline" tone="info">
      Necesitas conexión para iniciar sesión. Después podrás seguir usando Montana aunque te quedes
      sin señal.
    </AppAlert>

    <form class="stack" novalidate @submit.prevent="submit">
      <AppTextField
        v-model="form.email"
        label="Correo electrónico"
        type="email"
        autocomplete="email"
        inputmode="email"
        required
        :error="fieldErrors.email"
      />
      <AppTextField
        v-model="form.password"
        label="Contraseña"
        type="password"
        autocomplete="current-password"
        required
        :error="fieldErrors.password"
      />

      <AppAlert v-if="formError" tone="error">
        {{ formError }}
      </AppAlert>

      <AppButton type="submit" block :loading="submitting">
        {{ submitting ? 'Entrando…' : 'Entrar' }}
      </AppButton>
    </form>

    <p class="muted">
      <RouterLink :to="{ name: 'password-forgot' }">¿Olvidaste tu contraseña?</RouterLink>
    </p>
    <p class="muted">
      ¿No tienes cuenta?
      <RouterLink :to="{ name: 'register' }"> Regístrate </RouterLink>
    </p>
  </section>
</template>
