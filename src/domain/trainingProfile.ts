import { exerciseHistory } from './analytics'
import { dayNumber, dayString } from './dates'
import type { PlannedWorkout } from './schedule'
import type { WorkoutSession } from './sessions'
import type { TrainingCycle } from './training'
import type { Muscle } from './workouts'

export const profileGroups = {
  chest: { name: 'Грудь', muscles: ['chest'] },
  back: { name: 'Спина', muscles: ['lats', 'upperBack', 'lowerBack'] },
  shoulders: { name: 'Плечи', muscles: ['frontDelts', 'sideDelts', 'rearDelts'] },
  arms: { name: 'Руки', muscles: ['biceps', 'triceps', 'forearms'] },
  legs: { name: 'Ноги', muscles: ['quads', 'hamstrings', 'glutes', 'calves'] },
  core: { name: 'Кор', muscles: ['abs'] },
} satisfies Record<string, { name: string; muscles: Muscle[] }>

export type ProfileGroup = keyof typeof profileGroups
export const profilePeriods = { week: 'Неделя', month: 'Месяц', cycle: 'Цикл', all: 'Всё время' } as const
export type ProfilePeriod = keyof typeof profilePeriods
export const profileAxes = Object.keys(profileGroups) as ProfileGroup[]

interface Counts { direct: number; directSets: number; indirect: number }
type Details = Counts & { exercises: Map<string, Counts & { name: string }>; muscles: Map<Muscle, Counts> }
const counts = (): Counts => ({ direct: 0, directSets: 0, indirect: 0 })

export function trainingProfile(sessions: WorkoutSession[], plans: PlannedWorkout[], today: string, period: ProfilePeriod, cycle?: TrainingCycle) {
  const start = period === 'all' ? '1900-01-01' : period === 'cycle' ? cycle?.start ?? today : dayString(dayNumber(today) - (period === 'week' ? 6 : 29))
  const end = period === 'cycle' && cycle && cycle.end < today ? cycle.end : today
  const linked = new Map(plans.filter((plan) => !!plan.sessionId).map((plan) => [plan.sessionId, plan.cycleId]))
  const groups = Object.fromEntries(profileAxes.map((id) => [id, { ...counts(),
    exercises: new Map(), muscles: new Map(profileGroups[id].muscles.map((muscle) => [muscle, counts()])),
  }])) as Record<ProfileGroup, Details>
  if (period === 'cycle' && !cycle) return { groups, max: 0, selected: profileAxes[0]!, unclassified: 0 }
  const history = exerciseHistory(sessions).filter(({ date, session }) => date >= start && date <= end &&
    (period !== 'cycle' || (linked.get(session.id) ?? session.week?.cycleId) === cycle?.id))
  let unclassified = 0
  for (const { exercise, sets } of history) {
    const primary = new Set(exercise.primaryMuscles)
    const secondary = new Set(exercise.secondaryMuscles)
    if (!primary.size) unclassified += sets.length
    const directShare = primary.size ? sets.length / primary.size : 0
    for (const id of profileAxes) {
      const group = groups[id]
      let direct = 0
      let indirect = 0
      for (const muscle of profileGroups[id].muscles) {
        const totals = group.muscles.get(muscle)!
        if (primary.has(muscle)) {
          totals.direct += directShare
          totals.directSets += sets.length
          direct += directShare
        }
        if (secondary.has(muscle)) {
          totals.indirect += sets.length
          indirect = sets.length
        }
      }
      if (!direct && !indirect) continue
      const directSets = direct ? sets.length : 0
      group.direct += direct
      group.directSets += directSets
      group.indirect += indirect
      const previous = group.exercises.get(exercise.exerciseId) ?? counts()
      group.exercises.set(exercise.exerciseId, { name: exercise.name,
        direct: previous.direct + direct, directSets: previous.directSets + directSets, indirect: previous.indirect + indirect })
    }
  }
  const selected = profileAxes.reduce((best, id) => groups[id].direct > groups[best].direct ? id : best)
  return { groups, max: groups[selected].direct, selected, unclassified }
}
