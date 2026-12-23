<script setup lang="ts">
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()

const features = [
  {
    title: 'Tus equipos',
    text: 'Ve los equipos que capitaneas y desde cuándo existen.',
  },
  {
    title: 'Ligas y torneos',
    text: 'Encuentra cada liga, cómo llegar a su cancha y el reglamento de sus torneos.',
  },
  {
    title: 'Funciona sin señal',
    text: 'Lo que ya consultaste queda guardado en tu teléfono, para verlo aunque te quedes sin conexión en la cancha.',
  },
]
</script>

<template>
  <section class="page">
    <!-- For whoever just deleted theirs, so they know it went through. -->
    <AppAlert v-if="auth.accountDeleted" tone="success">Tu cuenta fue eliminada.</AppAlert>

    <header class="hero">
      <p class="hero__brand">Montana</p>
      <h1 class="hero__title">Tu liga de flag football, en tu teléfono.</h1>
      <p>
        Consulta tus equipos, las ligas y sus torneos desde la cancha, aunque la señal sea débil.
      </p>
    </header>

    <div class="stack">
      <AppButton :to="{ name: 'register' }" block>Crear cuenta</AppButton>
      <AppButton :to="{ name: 'login' }" variant="secondary" block>Iniciar sesión</AppButton>
    </div>

    <ul class="features">
      <li v-for="feature in features" :key="feature.title" class="card">
        <h2 class="card__title">{{ feature.title }}</h2>
        <p>{{ feature.text }}</p>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.hero {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-6) var(--space-4);
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.hero__brand {
  font-size: var(--font-size-sm);
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.hero__title {
  font-size: var(--font-size-xl);
  line-height: 1.2;
}

.features {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
