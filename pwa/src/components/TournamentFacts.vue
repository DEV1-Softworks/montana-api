<script setup lang="ts">
import { computed } from 'vue'
import { sportName } from '@/api/sports'
import { formatName } from '@/api/tournamentFormats'
import { formatDate } from '@/lib/format'

/**
 * A tournament's sport, when it starts and how it is played. Tournaments
 * created before the last two were asked for have neither until someone
 * edits them. The sport is left out where it is already on screen.
 */
const props = defineProps<{ sport?: number; startDate: string | null; format: number | null }>()

const sport = computed(() => (props.sport === undefined ? null : sportName(props.sport)))
const start = computed(() => (props.startDate ? formatDate(props.startDate) : null))
const played = computed(() => formatName(props.format))
</script>

<template>
  <p v-if="sport" class="muted">{{ sport }}</p>
  <p v-if="start" class="muted">Inicio: {{ start }}</p>
  <p v-if="played" class="muted">{{ played }}</p>
</template>
