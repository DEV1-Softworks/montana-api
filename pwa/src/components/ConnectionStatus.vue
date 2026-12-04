<script setup lang="ts">
import { computed } from 'vue'
import { isOnline } from '@/lib/connectivity'
import {
  dismissFailed,
  failedEntries,
  flush,
  pendingCount,
  retryFailed,
  syncing,
} from '@/lib/outbox'

const pendingText = computed(() =>
  pendingCount.value === 1 ? '1 cambio' : `${pendingCount.value} cambios`,
)
</script>

<template>
  <div class="status" aria-live="polite">
    <p v-if="!isOnline" class="status__bar status__bar--offline">
      <strong>Sin conexión.</strong>
      <template v-if="pendingCount > 0">
        Tienes {{ pendingText }} por enviar; se enviarán solos cuando vuelva la señal.
      </template>
      <template v-else> Puedes seguir usando Montana con los datos guardados. </template>
    </p>

    <p v-else-if="pendingCount > 0" class="status__bar status__bar--sync">
      <template v-if="syncing"> Enviando {{ pendingText }}… </template>
      <template v-else>
        Tienes {{ pendingText }} por enviar.
        <button type="button" class="status__action" @click="flush()">Enviar ahora</button>
      </template>
    </p>

    <div
      v-for="entry in failedEntries"
      :key="entry.id"
      class="status__bar status__bar--failed"
      role="alert"
    >
      <p>No se pudo guardar «{{ entry.label }}»: {{ entry.error }}</p>
      <div class="status__actions">
        <button type="button" class="status__action" @click="retryFailed(entry.id)">
          Reintentar
        </button>
        <button type="button" class="status__action" @click="dismissFailed(entry.id)">
          Descartar
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.status {
  position: sticky;
  top: 0;
  z-index: 10;
}

.status__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: calc(var(--space-2) + var(--safe-top)) var(--space-4) var(--space-2);
  font-size: var(--font-size-sm);
}

.status__bar--offline {
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
}

.status__bar--sync {
  background: var(--color-info-bg);
  color: var(--color-info-text);
}

.status__bar--failed {
  flex-direction: column;
  align-items: stretch;
  background: var(--color-error-bg);
  color: var(--color-error-text);
}

.status__actions {
  display: flex;
  gap: var(--space-2);
}

.status__action {
  min-height: 2.5rem;
  padding: 0 var(--space-3);
  border: 2px solid currentColor;
  border-radius: var(--radius);
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
</style>
