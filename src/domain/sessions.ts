import type { TrainingRole } from './programPresets'
import { closeFlow, newFlow } from './workoutStages'
import type { GuidedFlow, WorkoutStages } from './workoutStages'
import { defaultPolicy, progressionBasis, progressionKey } from './progression'
import type { ProgressionOrigin, ProgressionState } from './progression'
import { todayDate } from './dates'
import { weekOnDate, weekTypes } from './training'
import type { LoadFactors, TrainingCycle, WeekType } from './training'
import { parsePrescription, withWorkSetCount } from './workouts'
import type { Exercise, Prescription, WorkGoal, WorkoutTemplate } from './workouts'
import { goalFromTarget } from './workProgression'
import { number } from './validation'

export const maxSessionSets = 120

export const techniques = { good: 'Хорошая', fair: 'С отклонениями', poor: 'Плохая' } as const
export type SetKind = 'warmup' | 'work'
export type SetStatus = 'pending' | 'done' | 'skipped'

export interface SetTarget {
  weight?: number
  goalReps?: number
  minReps?: number
  maxReps?: number
  seconds?: number
  rir?: number
}

// Strings allow a draft such as "12," to survive a reload. Only confirmed values count.
export interface SetDraft {
  weight: string
  onlyThisSet?: boolean
  reps: string
  rir: string
  seconds: string
  technique: '' | keyof typeof techniques
  pain: boolean
  notes: string
}

export interface SetActual {
  weight?: number
  reps?: number
  rir?: number
  seconds?: number
  technique?: keyof typeof techniques
  pain: boolean
  notes: string
}

export interface SessionSet {
  id: string
  kind: SetKind
  status: SetStatus
  target: SetTarget
  draft: SetDraft
  actual?: SetActual
  endedAt?: number
}

export interface SessionExercise {
  id: string
  exerciseId: string
  name: string
  role?: TrainingRole
  equipment?: NonNullable<Exercise['equipment']>
  primaryMuscles: Exercise['primaryMuscles']
  secondaryMuscles: Exercise['secondaryMuscles']
  base: Prescription
  origin?: ProgressionOrigin
  adjusted: Prescription
  beforeGentle?: {weight?:number; rest:number; sets:SessionSet[]; removed:string[]}
  workingWeight?: number
  starterPositionId?: string
  finishedEarly?: true
  skipped: boolean
  sets: SessionSet[]
}

export interface SessionWeek {
  cycleId: string
  cycleName: string
  type: WeekType
  number: number
  factors: LoadFactors
}

export interface RestTimer {
  durationMs: number
  deadline: number | null
  remainingMs: number
  resumeWithSession: boolean
  setId?: string
}

export interface WorkoutSession {
  id: string
  revision: number
  activeKey?: 'current'
  templateId: string
  name: string
  templateNotes: string
  date?: string
  startedAt: number
  endedAt: number | null
  pausedAt: number | null
  pausedMs: number
  early: boolean
  week?: SessionWeek
  exercises: SessionExercise[]
  selectedId: string | null
  rest: RestTimer | null
  notes: string
  flow?: GuidedFlow
  initialStages?: WorkoutStages
  plannedSeconds?: number
  manualDurationSeconds?: number
  gentle?: boolean
  carryChanges?: boolean
}

export const emptySetDraft: SetDraft = {
  weight: '', reps: '', rir: '', seconds: '', technique: '', pain: false, notes: '',
}

export function draftFromActual(fact: SetActual): SetDraft {
  return {
    weight: String(fact.weight ?? ''), reps: String(fact.reps ?? ''), seconds: String(fact.seconds ?? ''),
    rir: String(fact.rir ?? ''), technique: fact.technique ?? '', notes: fact.notes, pain: fact.pain,
  }
}

export function weekAtStart(cycles: TrainingCycle[], now: number): SessionWeek | undefined {
  return weekAtDate(cycles, todayDate(new Date(now)))
}

export function workoutDate(session: Pick<WorkoutSession, 'date' | 'startedAt'>) {
  return session.date ?? todayDate(new Date(session.startedAt))
}

export function weekAtDate(cycles: TrainingCycle[], date: string) {
  const cycle = cycles.filter((item) => item.start <= date && date <= item.end)
    .sort((a, b) => b.start.localeCompare(a.start) || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id))[0]
  const week = cycle && weekOnDate(cycle, date)
  return cycle && week ? {
    cycleId: cycle.id, cycleName: cycle.name, type: week.type, number: week.number, factors: { ...cycle.factors[week.type] },
  } : undefined
}

export function adjustPrescription(input: Prescription, week?: SessionWeek): Prescription {
  const base = parsePrescription(input)
  if (!week) return base
  const { weightFactor, setFactor, rir } = week.factors
  const workSets = Math.min(50, Math.max(1, Math.round(base.workSets * setFactor)))
  const adjusted = withWorkSetCount(base, workSets)
  if (!('baseWeight' in adjusted)) return adjusted.kind === 'timed' ? adjusted : { ...adjusted, rir }
  // A larger counterweight reduces effort, so the scaling is inverse.
  const scaleWeight = (weight: number) => Math.min(2000, Math.round(
    (adjusted.kind === 'assisted' ? weight / weightFactor : weight * weightFactor) * 1000) / 1000)
  return { ...adjusted, rir, baseWeight: scaleWeight(adjusted.baseWeight), ...(adjusted.workGoals ? {
    workGoals: adjusted.workGoals.map(goal => goal.weight === undefined ? goal : { ...goal, weight: scaleWeight(goal.weight) }),
  } : {}) }
}

function targetFor(plan: Prescription, kind: SetKind, goal?: WorkGoal): SetTarget {
  if (plan.kind === 'timed') return { seconds: kind === 'warmup' ? plan.warmupSetSeconds ?? plan.durationSeconds : goal?.seconds ?? plan.durationSeconds }
  if (kind === 'warmup' && plan.warmupSetSeconds !== undefined) return { seconds: plan.warmupSetSeconds }
  return {
    ...('baseWeight' in plan && kind === 'work' ? { weight: goal?.weight ?? plan.baseWeight } : {}),
    minReps: plan.minReps, maxReps: plan.maxReps, ...(kind === 'work' ? { rir: plan.rir } : {}),
    ...(kind === 'work' && goal?.reps !== undefined ? { goalReps: goal.reps } : {}),
  }
}

export function newSet(plan: Prescription, kind: SetKind, id: string, workIndex?: number): SessionSet {
  return { id, kind, status: 'pending', target: targetFor(plan, kind, workIndex === undefined ? undefined : plan.workGoals?.[workIndex]), draft: { ...emptySetDraft } }
}

export function snapshotExercise(
  exercise: Exercise, input: Prescription, id: string, nextId: () => string, week?: SessionWeek, reps?: number[], role?: TrainingRole,
): SessionExercise {
  const base = parsePrescription(input)
  const adjusted = adjustPrescription(base, week)
  return {
    id, exerciseId: exercise.id, name: exercise.name,
    ...(role ? { role } : {}),
    ...(exercise.equipment ? { equipment: exercise.equipment } : {}),
    primaryMuscles: [...exercise.primaryMuscles], secondaryMuscles: [...exercise.secondaryMuscles],
    base, adjusted, skipped: false,
    sets: [
      ...Array.from({ length: adjusted.warmupSets }, (_, index) => {
        const set = newSet(adjusted, 'warmup', nextId())
        const goal = adjusted.warmupGoals?.[index]
        if (!goal || set.target.seconds !== undefined) return set
        const workingMinimum = 'baseWeight' in adjusted ? Math.min(adjusted.baseWeight,
          ...(adjusted.workGoals?.flatMap(row => row.weight === undefined ? [] : [row.weight]) ?? [])) : undefined
        const weight = workingMinimum !== undefined && goal.weight !== undefined && goal.weight < workingMinimum
          ? goal.weight : undefined
        return { ...set, target: { minReps: goal.reps, maxReps: goal.reps, goalReps: goal.reps,
          ...(weight === undefined ? {} : { weight }) } }
      }),
      ...Array.from({ length: adjusted.workSets }, (_, index) => {
        const set = newSet(adjusted, 'work', nextId(), index)
        const goalReps = reps?.[index]
        return goalReps === undefined || adjusted.workGoals ? set : { ...set, target: { ...set.target, goalReps } }
      }),
    ],
  }
}

export function createSession(
  template: WorkoutTemplate, library: Exercise[], cycles: TrainingCycle[], now: number, nextId: () => string,
  states: ProgressionState[] = [], guided = false, date?: string, fixedTargets?: ReadonlySet<string>,
): WorkoutSession {
  const week = weekAtDate(cycles, date ?? todayDate(new Date(now)))
  const byId = new Map(library.map((exercise) => [exercise.id, exercise]))
  const byPosition = new Map(states.map((state) => [state.id, state]))
  const exercises = template.items.map((item) => {
    const exercise = byId.get(item.exerciseId)
    if (!exercise) throw new Error('В шаблоне отсутствует упражнение.')
    const stored = byPosition.get(progressionKey(template.id, item.id))
    const state = stored?.exerciseId === exercise.id && stored.basis === progressionBasis(item.prescription) ? stored : undefined
    const snapshot = snapshotExercise(exercise, item.prescription, nextId(), nextId, fixedTargets?.has(item.id) ? undefined : week, state?.reps, item.role)
    const required = snapshot.sets.filter((set) => set.kind === 'work').map(({ id, target }) => ({ id, target: { ...target } }))
    return {
      ...snapshot, origin: {
        positionId: item.id, policy: state?.policy ?? { ...defaultPolicy }, required,
        ...(state ? { generation: state.generation } : {}),
      },
    }
  })
  return {
    id: nextId(), revision: 0, activeKey: 'current', templateId: template.id, name: template.name,
    templateNotes: template.notes, ...(date ? { date } : {}), startedAt: now, endedAt: null, pausedAt: null, pausedMs: 0, early: false,
    ...(week ? { week } : {}), ...(guided ? { flow: newFlow(template.stages, template.warmupSeconds, exercises.length > 0) } : {}), exercises, selectedId: exercises[0]?.id ?? null, rest: null, notes: '',
  }
}

export function updateExercise(session: WorkoutSession, id: string, update: (entry: SessionExercise) => SessionExercise) {
  return { ...session, exercises: session.exercises.map((entry) => entry.id === id ? update(entry) : entry) }
}

export function updateSet(session: WorkoutSession, exerciseId: string, id: string, update: (entry: SessionSet) => SessionSet) {
  return updateExercise(session, exerciseId, (entry) => ({
    ...entry, sets: entry.sets.map((set) => set.id === id ? update(set) : set),
  }))
}

export function clearSetResult(set: SessionSet, status: 'pending' | 'skipped', now?: number): SessionSet {
  const { actual: _actual, endedAt: _endedAt, ...rest } = set
  return { ...rest, status, ...(now !== undefined && status === 'skipped' ? { endedAt: now } : {}) }
}

export function changeExercisePlan(
  exercise: SessionExercise, plan: Prescription, count: number, nextId: () => string, remainingReps?: number[],
): SessionExercise {
  let adjusted = parsePrescription(withWorkSetCount(plan, Math.max(1, count)))
  const workDone = exercise.sets.filter((set) => set.kind === 'work' && set.status !== 'pending').length
  if (count < workDone) throw new Error('Количество рабочих подходов меньше числа уже отмеченных подходов.')
  const warmupCount = exercise.sets.filter((set) => set.kind === 'warmup').length
  if (warmupCount + count + (exercise.beforeGentle?.removed.length ?? 0) > maxSessionSets) {
    throw new Error(`В упражнении может быть не больше ${maxSessionSets} подходов с учётом разминки и восстановленного плана.`)
  }
  const pending = exercise.sets.filter((set) => set.kind === 'work' && set.status === 'pending')
  const remaining = count - workDone
  if (remainingReps && (remainingReps.length !== remaining || adjusted.kind === 'timed')) {
    throw new Error('Проверьте цели оставшихся рабочих подходов.')
  }
  // Retain entered results and ids. Removing a draft with entered facts must be explicit.
  if (pending.slice(remaining).some((set) => JSON.stringify(set.draft) !== JSON.stringify(emptySetDraft))) {
    throw new Error('У удаляемых подходов есть черновики. Уберите их по одному после подтверждения.')
  }
  const keep = new Set(pending.slice(0, remaining).map((set) => set.id))
  const range = exercise.adjusted
  const sameRange = adjusted.kind !== 'timed' && range.kind !== 'timed' &&
    adjusted.minReps === range.minReps && adjusted.maxReps === range.maxReps
  const weight = 'baseWeight' in plan && 'baseWeight' in range && plan.baseWeight !== (exercise.workingWeight ?? range.baseWeight)
    ? number(plan.baseWeight, 'Плановый вес', 0, 2000) : undefined
  const seconds = plan.kind === 'timed' && range.kind === 'timed' && plan.durationSeconds !== range.durationSeconds
    ? number(plan.durationSeconds, 'Длительность подхода', 1, 3600, true) : undefined
  const updatedTarget = (index: number, saved?: SetTarget) => {
    const target = targetFor(adjusted, 'work', adjusted.workGoals?.[index])
    if (adjusted.kind === 'timed') return { seconds: seconds ?? saved?.seconds ?? target.seconds! }
    if (weight !== undefined) target.weight = weight
    else if (adjusted.workGoals && saved?.weight !== undefined) target.weight = saved.weight
    const savedGoal = saved?.goalReps
    if (savedGoal === undefined || (!sameRange && (savedGoal < adjusted.minReps || savedGoal > adjusted.maxReps))) return target
    return { ...target, goalReps: savedGoal, minReps: Math.min(adjusted.minReps, savedGoal), maxReps: Math.max(adjusted.maxReps, savedGoal) }
  }
  let workIndex = 0
  const sets = exercise.sets.filter((set) => set.kind === 'warmup' || set.status !== 'pending' || keep.has(set.id))
    .map((set) => {
      if (set.kind !== 'work') return set
      const index = workIndex++
      return set.status === 'pending' ? { ...set, target: updatedTarget(index, set.target) } : set
    })
  for (let index = pending.length; index < remaining; index += 1) {
    sets.push({ ...newSet(adjusted, 'work', nextId()), target: updatedTarget(workIndex++) })
  }
  if (remainingReps && adjusted.kind !== 'timed') {
    let i = 0
    for (const row of sets) {
      if (row.kind !== 'work' || row.status !== 'pending') continue
      const goalReps = number(remainingReps[i++], 'Цель повторений', adjusted.minReps, adjusted.maxReps, true)
      row.target = { ...row.target, goalReps }
    }
  }
  if (adjusted.workGoals && count > 0) {
    const workGoals = sets.filter(set => set.kind === 'work').map(set => goalFromTarget(adjusted, set.target))
    adjusted = parsePrescription({ ...adjusted, workGoals })
  }
  return { ...exercise, adjusted, sets,
    ...(weight !== undefined ? { workingWeight: weight } : {}) }
}

export function removeExercise(session: WorkoutSession, id: string): WorkoutSession {
  const index = session.exercises.findIndex((item) => item.id === id)
  const exercises = session.exercises.filter((item) => item.id !== id)
  const selectedId = session.selectedId === id
    ? (exercises[index] ?? exercises.at(-1))?.id ?? null : session.selectedId
  const rest = session.exercises[index]?.sets.some((item) => item.id === session.rest?.setId) ? null : session.rest
  const flow = session.flow && { ...session.flow }
  if (flow?.setRun && session.exercises[index]?.sets.some((item) => item.id === flow.setRun?.id)) delete flow.setRun
  if (flow?.review === id) delete flow.review
  return { ...session, selectedId, exercises, rest, ...(flow ? { flow } : {}) }
}

export function remainingRest(rest: RestTimer, now: number): number {
  return Math.max(0, rest.deadline === null ? rest.remainingMs : rest.deadline - now)
}

export function startRest(seconds: number, now: number, setId?: string): RestTimer {
  const durationMs = Math.round(seconds * 1000)
  return { durationMs, deadline: durationMs ? now + durationMs : null, remainingMs: durationMs,
    resumeWithSession: false, ...(setId ? { setId } : {}) }
}

export function pauseSession(session: WorkoutSession, now: number): WorkoutSession {
  if (session.pausedAt !== null || session.endedAt !== null) return session
  const rest = session.rest
  return { ...session, pausedAt: now, rest: rest && rest.deadline !== null
    ? { ...rest, remainingMs: remainingRest(rest, now), deadline: null, resumeWithSession: remainingRest(rest, now) > 0 } : rest }
}

export function resumeSession(session: WorkoutSession, now: number): WorkoutSession {
  if (session.pausedAt === null || session.endedAt !== null) return session
  const rest = session.rest
  return { ...session, pausedAt: null, pausedMs: session.pausedMs + Math.max(0, now - session.pausedAt),
    rest: rest?.resumeWithSession ? { ...rest, deadline: now + rest.remainingMs, resumeWithSession: false } : rest }
}

export function sessionDuration(session: WorkoutSession, now: number): number {
  return Math.max(0, (session.endedAt ?? session.pausedAt ?? now) - session.startedAt - session.pausedMs)
}

export function finishSession(session: WorkoutSession, now: number, forecastCompleted = false): WorkoutSession {
  const { activeKey: _activeKey, ...resumed } = resumeSession(session, now)
  const early = resumed.exercises.some((exercise) => !exercise.skipped && exercise.sets.some((set) => set.status === 'pending'))
  return { ...resumed, endedAt: now, rest: null, early,
    ...(resumed.flow ? { flow: closeFlow(resumed.flow, sessionDuration(resumed, now)) } : {}), exercises: resumed.exercises.map((exercise) => ({
    ...exercise, ...(forecastCompleted && exercise.sets.some(({ kind, status }) => kind === 'work' && status === 'pending') ? { finishedEarly: true as const } : {}),
    sets: exercise.sets.map((set) => set.status === 'pending' ? clearSetResult(set, 'skipped', now) : set),
  })) }
}

export function sessionStats(session: WorkoutSession) {
  const sets = session.exercises.flatMap((exercise) => exercise.sets)
  const completed = sets.filter((set) => set.status === 'done')
  return {
    exercises: session.exercises.filter((exercise) => exercise.sets.some((set) => set.status === 'done')).length,
    resolved: session.exercises.filter((exercise) => !exercise.skipped && exercise.sets.some((set) => set.status === 'done') && exercise.sets.every((set) => set.status !== 'pending')).length,
    work: completed.filter((set) => set.kind === 'work').length,
    warmup: completed.filter((set) => set.kind === 'warmup').length,
    planned: sets.filter((set) => set.kind === 'work').length,
    skipped: sets.filter((set) => set.status === 'skipped').length,
    reps: completed.reduce((sum, set) => sum + (set.actual?.reps ?? 0), 0),
  }
}

export function exerciseVolume(exercise: SessionExercise): number | undefined {
  if (exercise.base.kind !== 'external' && exercise.base.kind !== 'weighted') return undefined
  const sets = exercise.sets.filter((set) => set.kind === 'work' && set.status === 'done' &&
    set.actual?.weight !== undefined && set.actual.reps !== undefined)
  if (!sets.length) return undefined
  return sets.reduce((sum, { actual }) => sum + (actual?.weight ?? 0) * (actual?.reps ?? 0), 0)
}

export function sessionWeekLabel(week: SessionWeek | undefined): string {
  return week ? `${weekTypes[week.type]} неделя · ${week.cycleName} · № ${week.number}` : 'Вне тренировочного цикла'
}
