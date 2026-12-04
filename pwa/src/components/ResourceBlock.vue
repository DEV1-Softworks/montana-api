<script setup lang="ts" generic="T">
import { computed } from 'vue'
import type { CachedResource } from '@/lib/cache'
import { errorMessage } from '@/lib/errors'
import AppAlert from './AppAlert.vue'

/**
 * Shows a saved/refreshed resource (see useCachedResource): a loading note
 * the first time, the error if there is nothing saved to fall back on, the
 * empty text for an empty list, or the data itself through the slot.
 */
const props = defineProps<{
  resource: CachedResource<T>
  loadingText: string
  emptyText: string
}>()

defineSlots<{ default(props: { data: T }): unknown }>()

const data = computed(() => props.resource.data.value)
const error = computed(() => props.resource.error.value)
const refreshing = computed(() => props.resource.refreshing.value)
const isEmpty = computed(() => Array.isArray(data.value) && data.value.length === 0)
</script>

<template>
  <template v-if="data === undefined">
    <AppAlert v-if="error && !refreshing" tone="error">
      {{ errorMessage(error) }}
    </AppAlert>
    <p v-else class="muted">{{ loadingText }}</p>
  </template>
  <p v-else-if="isEmpty" class="muted">{{ emptyText }}</p>
  <slot v-else :data="data" />
</template>
