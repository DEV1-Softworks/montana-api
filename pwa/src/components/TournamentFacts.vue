<script setup lang="ts">
import { computed } from 'vue'
import { branchName } from '@/api/branches'
import { sportName } from '@/api/sports'
import { formatName } from '@/api/tournamentFormats'
import { formatDate } from '@/lib/format'

/**
 * A tournament's sport and branch, when it starts and how it is played.
 * Tournaments created before any of these was asked for don't have it
 * until someone edits them. The sport is left out where it is already on
 * screen, and the groups are only told when there is more than one.
 */
const props = defineProps<{
  sport?: number
  branch?: number | null
  startDate: string | null
  format: number | null
  groupCount?: number
}>()

const sport = computed(() => (props.sport === undefined ? null : sportName(props.sport)))
const branch = computed(() => branchName(props.branch))
const start = computed(() => (props.startDate ? formatDate(props.startDate) : null))
const played = computed(() => formatName(props.format))
const groups = computed(() =>
  props.groupCount !== undefined && props.groupCount > 1 ? `${props.groupCount} grupos` : null,
)
</script>

<template>
  <p v-if="sport" class="muted">{{ sport }}</p>
  <p v-if="branch" class="muted">{{ branch }}</p>
  <p v-if="start" class="muted">Inicio: {{ start }}</p>
  <p v-if="played" class="muted">{{ played }}</p>
  <p v-if="groups" class="muted">{{ groups }}</p>
</template>
