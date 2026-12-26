<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  fixtureName,
  fixtureTitle,
  matchName,
  missingTeam,
  moveNotice,
  pendingFixtureChanges,
  whenAndWhere,
} from '@/api/fixtures'
import { dayAtField, outcome, teamMatches, type TeamFixture } from '@/api/teamFixtures'
import type { CachedResource } from '@/lib/cache'
import { pendingEntries } from '@/lib/outbox'
import AppAlert from './AppAlert.vue'
import AppButton from './AppButton.vue'
import ResourceBlock from './ResourceBlock.vue'

/**
 * A team's matches in all its tournaments: the next one first, then the
 * ones after it, the postponed ones and the ones behind it. Players open their team to see
 * when they play, so they don't have to look through each schedule.
 */
const props = defineProps<{ teamId: number; fixtures: CachedResource<TeamFixture[]> }>()

/** How many matches each list shows until asked for all of them. */
const SHOWN = 3

const matches = computed(() => teamMatches(props.fixtures.data.value ?? []))
/** What to tell of a match that moved, while its day hasn't passed at its field. */
const moved = (fixture: TeamFixture) => moveNotice(fixture, dayAtField(fixture))
const allUpcoming = ref(false)
const allPast = ref(false)
const upcoming = computed(() =>
  allUpcoming.value ? matches.value.upcoming : matches.value.upcoming.slice(0, SHOWN),
)
const past = computed(() =>
  allPast.value ? matches.value.past : matches.value.past.slice(0, SHOWN),
)

// Only the API lists a team's matches, so changes waiting to be sent, which
// only a league's responsible user makes, aren't in it. Once they are
// sent, it is asked for again.
const waiting = computed(() => pendingFixtureChanges(pendingEntries.value))

watch(waiting, (now, before) => {
  if (now < before) {
    void props.fixtures.refresh()
  }
})

/** The tournament's schedule, where the match is listed with the rest of its round. */
function schedule(fixture: TeamFixture) {
  return {
    name: 'fixtures',
    params: { id: fixture.tournament.league_id, tournamentId: fixture.tournament.id },
  }
}
</script>

<template>
  <section class="card" aria-labelledby="fixtures-title">
    <h2 id="fixtures-title" class="card__title">Partidos</h2>
    <AppAlert v-if="waiting > 0" tone="info">
      Hay cambios de partidos por enviar. Se verán aquí cuando se envíen.
    </AppAlert>
    <ResourceBlock
      :resource="fixtures"
      loading-text="Cargando los partidos…"
      empty-text="Este equipo todavía no tiene partidos. Aparecerán aquí cuando un torneo en el que juegue cree los suyos."
    >
      <p class="muted">En cada partido, el primer equipo es el local.</p>

      <div class="matches">
        <h3 class="matches__title">Próximo partido</h3>
        <div v-if="matches.next" class="match match--next">
          <strong class="match__teams">{{ fixtureName(matches.next) }}</strong>
          <span>{{ whenAndWhere(matches.next) }}</span>
          <span v-if="moved(matches.next)" class="moved-note">
            {{ moved(matches.next) }}
          </span>
          <RouterLink :to="schedule(matches.next)">
            {{ matchName(matches.next) }} · {{ matches.next.tournament.tournament_name }}
          </RouterLink>
        </div>
        <p v-else-if="matches.postponed.length > 0" class="muted">
          No tiene partidos con día: los que le faltan están pospuestos.
        </p>
        <p v-else class="muted">No tiene partidos por jugar.</p>
      </div>

      <div v-if="upcoming.length > 0" class="matches">
        <h3 class="matches__title">Después</h3>
        <ul class="list">
          <li v-for="fixture in upcoming" :key="fixture.id" class="list__item match">
            <strong class="match__teams">{{ fixtureName(fixture) }}</strong>
            <span class="muted">{{ whenAndWhere(fixture) }}</span>
            <span v-if="moved(fixture)" class="moved-note">{{ moved(fixture) }}</span>
            <RouterLink :to="schedule(fixture)">
              {{ matchName(fixture) }} · {{ fixture.tournament.tournament_name }}
            </RouterLink>
          </li>
        </ul>
        <AppButton
          v-if="upcoming.length < matches.upcoming.length"
          variant="secondary"
          block
          @click="allUpcoming = true"
        >
          Ver los {{ matches.upcoming.length }} que siguen
        </AppButton>
      </div>

      <div v-if="matches.postponed.length > 0" class="matches">
        <h3 class="matches__title">Pospuestos</h3>
        <ul class="list">
          <li v-for="fixture in matches.postponed" :key="fixture.id" class="list__item match">
            <strong class="match__teams">{{ fixtureName(fixture) }}</strong>
            <span class="moved-note">{{ moved(fixture) }}</span>
            <RouterLink :to="schedule(fixture)">
              {{ matchName(fixture) }} · {{ fixture.tournament.tournament_name }}
            </RouterLink>
          </li>
        </ul>
      </div>

      <div v-if="past.length > 0" class="matches">
        <h3 class="matches__title">Anteriores</h3>
        <ul class="list">
          <li v-for="fixture in past" :key="fixture.id" class="list__item match">
            <strong class="match__teams">{{ fixtureTitle(fixture) }}</strong>
            <span>{{ outcome(fixture, teamId) ?? 'Falta el resultado' }}</span>
            <span v-if="missingTeam(fixture)" class="muted">
              {{ missingTeam(fixture)?.team_name }} no se presentó.
            </span>
            <span class="muted">{{ whenAndWhere(fixture) }}</span>
            <RouterLink :to="schedule(fixture)">
              {{ matchName(fixture) }} · {{ fixture.tournament.tournament_name }}
            </RouterLink>
          </li>
        </ul>
        <AppButton
          v-if="past.length < matches.past.length"
          variant="secondary"
          block
          @click="allPast = true"
        >
          Ver los {{ matches.past.length }} anteriores
        </AppButton>
      </div>
    </ResourceBlock>
  </section>
</template>

<style scoped>
.matches {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.matches + .matches {
  margin-top: var(--space-3);
}

.matches__title {
  font-size: var(--font-size-md);
}

.match {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.match--next {
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.match__teams {
  overflow-wrap: anywhere;
}
</style>
