<script setup lang="ts">
import { computed } from 'vue'
import { formatName } from '@/api/tournamentFormats'
import { formatDate } from '@/lib/format'

/**
 * When a tournament starts and how it is played. Tournaments created before
 * these were asked for have neither until someone edits them.
 */
const props = defineProps<{ startDate: string | null; format: number | null }>()

const start = computed(() => (props.startDate ? formatDate(props.startDate) : null))
const played = computed(() => formatName(props.format))
</script>

<template>
  <p v-if="start" class="muted">Inicio: {{ start }}</p>
  <p v-if="played" class="muted">{{ played }}</p>
</template>
