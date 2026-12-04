<script setup lang="ts">
import { computed } from 'vue'
import type { CachedResource } from '@/lib/cache'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import AppButton from './AppButton.vue'

type ResourceStatus = Pick<CachedResource<unknown>, 'storedAt' | 'refreshing' | 'error' | 'refresh'>

/**
 * How current the data on a screen is, and a button to refresh it all.
 * With several resources it reports the oldest copy and the first problem.
 */
const props = defineProps<{ resources: ResourceStatus[] }>()

const refreshing = computed(() => props.resources.some((resource) => resource.refreshing.value))
const error = computed(() => props.resources.find((resource) => resource.error.value)?.error.value)
const oldest = computed(() => {
  const times = props.resources
    .map((resource) => resource.storedAt.value)
    .filter((time): time is number => time !== null)

  return times.length === 0 ? null : formatDateTime(Math.min(...times))
})

function refreshAll(): void {
  void Promise.all(props.resources.map((resource) => resource.refresh()))
}
</script>

<template>
  <div class="freshness">
    <p v-if="error" class="muted" role="status">
      <template v-if="oldest">Mostrando la información guardada del {{ oldest }}.</template>
      No se pudo actualizar: {{ errorMessage(error) }}
    </p>
    <p v-else-if="oldest" class="muted">Actualizado: {{ oldest }}</p>
    <AppButton variant="secondary" :loading="refreshing" @click="refreshAll">
      {{ refreshing ? 'Actualizando…' : 'Actualizar' }}
    </AppButton>
  </div>
</template>

<style scoped>
.freshness {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}
</style>
