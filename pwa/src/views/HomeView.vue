<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { fetchCurrentUser, type CurrentUser } from '@/api/profile'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import { useCachedResource } from '@/lib/cache'
import { errorMessage } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { pendingCount } from '@/lib/outbox'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()

async function loadCurrentUser(): Promise<CurrentUser | null> {
  try {
    return await fetchCurrentUser(auth.token ?? '')
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    }

    throw error
  }
}

const {
  data: user,
  storedAt,
  refreshing,
  error,
  load,
  refresh,
} = useCachedResource('current-user', loadCurrentUser)

onMounted(() => void load())

const dateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' })

const greeting = computed(() => (user.value ? `Hola, ${user.value.name}` : 'Hola'))
const updatedAt = computed(() =>
  storedAt.value === null ? null : dateFormat.format(new Date(storedAt.value)),
)

const confirmingLogout = ref(false)
const pendingText = computed(() =>
  pendingCount.value === 1 ? '1 cambio' : `${pendingCount.value} cambios`,
)

async function logout(): Promise<void> {
  if (pendingCount.value > 0 && !confirmingLogout.value) {
    confirmingLogout.value = true

    return
  }

  confirmingLogout.value = false
  await auth.logout()
}
</script>

<template>
  <section class="page">
    <header>
      <h1 class="page__title">
        {{ greeting }}
      </h1>
    </header>

    <div class="card">
      <p v-if="user === undefined && refreshing">Cargando tu información…</p>

      <AppAlert v-else-if="user === undefined && error" tone="error">
        {{ errorMessage(error) }}
      </AppAlert>

      <template v-else-if="user === null">
        <p>Aún no completas tu perfil.</p>
        <p class="muted">Pronto podrás hacerlo desde aquí.</p>
      </template>

      <template v-else-if="user">
        <p>{{ user.email }}</p>
        <p v-if="user.profile" class="muted">
          {{ user.profile.first_name }} {{ user.profile.last_name }}
        </p>
      </template>

      <p v-if="user !== undefined && error" class="muted" role="status">
        Mostrando la información guardada del {{ updatedAt }}. No se pudo actualizar:
        {{ errorMessage(error) }}
      </p>
      <p v-else-if="updatedAt" class="muted">Actualizado: {{ updatedAt }}</p>

      <AppButton variant="secondary" :loading="refreshing" @click="refresh">
        {{ refreshing ? 'Actualizando…' : 'Actualizar' }}
      </AppButton>
    </div>

    <div class="card">
      <p class="muted">Próximamente: tu perfil, equipos, ligas y torneos.</p>
    </div>

    <div class="stack">
      <AppAlert v-if="confirmingLogout" tone="warning">
        Tienes {{ pendingText }} sin enviar. Si cierras sesión ahora se perderán.
      </AppAlert>
      <AppButton variant="secondary" block @click="logout">
        {{ confirmingLogout ? 'Cerrar sesión de todos modos' : 'Cerrar sesión' }}
      </AppButton>
      <AppButton v-if="confirmingLogout" block @click="confirmingLogout = false">
        Seguir conectado
      </AppButton>
    </div>
  </section>
</template>
