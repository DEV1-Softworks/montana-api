<script setup lang="ts">
import { computed } from 'vue'
import { groupName } from '@/api/groups'
import { sportRules } from '@/api/sports'
import type { Standing } from '@/api/standings'

/**
 * A tournament's table, first to last, with what its columns mean. A
 * sport's table counts what it scores, and gives a win what it is worth.
 * A tournament with groups has one table for each, under its name.
 */
const props = defineProps<{ rows: Standing[]; sport?: number }>()

/** The rows of each group, in the groups' order; one table without a name when there are none. */
const tables = computed(() => {
  const byGroup = new Map<number, Standing[]>()

  for (const row of props.rows) {
    const group = row.group_number ?? 0
    byGroup.set(group, [...(byGroup.get(group) ?? []), row])
  }

  return [...byGroup]
    .sort(([one], [other]) => one - other)
    .map(([group, rows]) => ({ group, name: group === 0 ? null : groupName(group), rows }))
})

const rules = computed(() => sportRules(props.sport))
/** What a team scored less what it let in: "DG" in soccer, "AVG" in American football. */
const difference = computed(() => rules.value.difference)
const differenceTitle = computed(
  () => difference.value.name.charAt(0).toUpperCase() + difference.value.name.slice(1),
)

/** "+3", "0" or "−2", with a real minus sign. */
function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value).replace('-', '−')
}
</script>

<template>
  <table v-for="table in tables" :key="table.group" class="standings">
    <caption v-if="table.name" class="standings__group">
      {{
        table.name
      }}
    </caption>
    <thead>
      <tr>
        <th scope="col"><abbr title="Posición">#</abbr></th>
        <th scope="col" class="standings__team">Equipo</th>
        <th scope="col"><abbr title="Partidos jugados">PJ</abbr></th>
        <th scope="col">
          <abbr :title="differenceTitle">{{ difference.short }}</abbr>
        </th>
        <th scope="col"><abbr title="Puntos">Pts</abbr></th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in table.rows" :key="row.team.id">
        <td>{{ row.position }}</td>
        <th scope="row" class="standings__team">
          {{ row.team.team_name }}
          <span class="muted standings__detail">
            {{ row.won }} G · {{ row.drawn }} E · {{ row.lost }} P · {{ row.score_for }}:{{
              row.score_against
            }}
          </span>
        </th>
        <td>{{ row.played }}</td>
        <td>{{ signed(row.score_difference) }}</td>
        <td class="standings__points">{{ row.points }}</td>
      </tr>
    </tbody>
  </table>
  <div class="standings__legend">
    <p class="muted">
      PJ: partidos jugados. {{ difference.short }}: {{ difference.meaning }}. Pts: puntos de la
      tabla. Bajo cada equipo: ganados (G), empatados (E), perdidos (P) y {{ rules.scoreName }} a
      favor y en contra.
    </p>
    <p class="muted">
      Ganar da {{ rules.pointsForWin }} puntos de la tabla y empatar, 1. Los empates en la tabla se
      deciden por {{ difference.name }}, luego por {{ rules.scoreName }} a favor y luego por los
      partidos entre esos equipos.
    </p>
    <p v-if="tables.length > 1" class="muted">
      Cada equipo juega contra los de su grupo. A la {{ rules.playoffsName }} pasan primero los
      primeros de cada grupo, luego los segundos, y así. Entre equipos de grupos distintos decide lo
      que cada uno consiguió por partido jugado.
    </p>
  </div>
</template>

<style scoped>
.standings {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.standings th,
.standings td {
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--color-border);
  text-align: right;
  vertical-align: top;
}

.standings .standings__team {
  width: 100%;
  padding-inline: var(--space-2);
  text-align: left;
  overflow-wrap: anywhere;
}

.standings__group {
  padding-block: var(--space-2) var(--space-1);
  font-weight: 700;
  text-align: left;
}

.standings abbr {
  text-decoration: none;
}

.standings__detail {
  display: block;
  font-weight: 400;
}

.standings__points {
  font-weight: 700;
}

.standings__legend {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
</style>
