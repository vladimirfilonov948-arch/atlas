import { clearSetResult, maxSessionSets, newSet, remainingRest, sessionDuration, updateExercise } from './sessions'
import type { SessionExercise, SessionSet, SetKind, WorkoutSession } from './sessions'
import { goalFromTarget } from './workProgression'
import { cardioTime, phaseOrder, presentPhases } from './workoutStages'
import type { Phase } from './workoutStages'

export function activeWorkWeight(exercise: SessionExercise) {
  return exercise.workingWeight ?? ('baseWeight' in exercise.adjusted ? exercise.adjusted.baseWeight : undefined)
}

export function draftWeight(raw: string) {
  const value = Number(raw.trim().replace(',', '.'))
  return /^\d+(?:[.,]\d+)?$/.test(raw.trim()) && value >= 0 && value <= 2000 ? value : undefined
}

export function withWorkingWeight(exercise: SessionExercise, weight: number): SessionExercise {
  if (!('baseWeight' in exercise.adjusted) || !exercise.adjusted.workGoals && weight === activeWorkWeight(exercise)) return exercise
  return { ...exercise, workingWeight: weight, sets: exercise.sets.map((set) =>
    set.kind === 'work' && set.status === 'pending' && !set.draft.onlyThisSet ? { ...set, target: { ...set.target, weight } } : set) }
}

export function withStarterWeight(exercise: SessionExercise, weight: number): SessionExercise {
  if (!exercise.starterPositionId || !('baseWeight' in exercise.base) || !('baseWeight' in exercise.adjusted)) return exercise
  const { starterPositionId: _pending, ...rest } = exercise
  const origin = rest.origin && { ...rest.origin, required: rest.origin.required.map(row => ({ ...row, target: { ...row.target, weight } })) }
  return { ...rest, base: { ...rest.base, baseWeight: weight } as typeof exercise.base,
    adjusted: { ...rest.adjusted, baseWeight: weight } as typeof exercise.adjusted,
    workingWeight: weight, ...(origin ? { origin } : {}),
    sets: rest.sets.map(row => row.kind === 'work' && row.status === 'pending' ? { ...row, target: { ...row.target, weight } } : row) }
}

export function followSetWeight(exercise: SessionExercise, set: SessionSet, weight?: number) {
  const single = set.draft.onlyThisSet ?? !!exercise.adjusted.workGoals
  return set.status === 'pending' && set.kind === 'work' && !single && weight !== undefined
    ? withWorkingWeight(exercise, weight) : exercise
}

export function withWorkCount(exercise: SessionExercise, sets: SessionSet[]) {
  const work = sets.filter(({ kind }) => kind === 'work')
  const workSets = work.length
  return {
    ...exercise, sets,
    adjusted: workSets >= 1 && workSets <= 50 ? { ...exercise.adjusted, workSets, ...(exercise.adjusted.workGoals ? {
      workGoals: work.map(set => goalFromTarget(exercise.adjusted, set.target)),
    } : {}) } : exercise.adjusted,
  }
}

function countWithGentleReserve(exercise: SessionExercise) {
  return exercise.sets.length + (exercise.beforeGentle?.removed.length ?? 0)
}

export function canAddSessionSet(exercise: SessionExercise) {
  return countWithGentleReserve(exercise) < maxSessionSets
}

export function canRestoreGentle(session: WorkoutSession) {
  return session.exercises.every(exercise => countWithGentleReserve(exercise) <= maxSessionSets)
}

export function addSessionSet(session: WorkoutSession, exerciseId: string, kind: SetKind, id: string) {
  return updateExercise(session, exerciseId, (entry) => {
    if (!canAddSessionSet(entry)) return entry
    const weight = entry.adjusted.workGoals ? entry.sets.filter(row => row.kind === 'work').at(-1)?.target.weight ?? activeWorkWeight(entry) : activeWorkWeight(entry)
    const set = newSet(entry.adjusted, kind, id)
    if (kind === 'work' && weight !== undefined) set.target.weight = weight
    const index = kind === 'warmup' && !session.flow?.setRun ? entry.sets.findIndex((row) => row.status === 'pending' && row.kind === 'work') : -1
    const sets = [...entry.sets]
    sets.splice(index === -1 ? sets.length : index, 0, set)
    return kind === 'work' ? withWorkCount(entry, sets) : { ...entry, sets }
  })
}

export function removePendingSet(session: WorkoutSession, exerciseId: string, setId: string, skip: boolean, now: number) {
  const flow = session.flow && { ...session.flow }
  const set = session.exercises.find(e => e.id === exerciseId)?.sets.find(s => s.id === setId)
  if (!set || set.status !== 'pending' || (!skip && !removableSet(session,set))) return session
  if (flow?.setRun?.id === setId) delete flow.setRun
  return { ...updateExercise(session, exerciseId, (exercise) => {
    const sets = skip ? exercise.sets.map((set) => set.id === setId && set.status === 'pending' ? clearSetResult(set, 'skipped', now) : set)
      : exercise.sets.filter((set) => set.id !== setId || set.status !== 'pending')
    return !skip && set.kind === 'work' ? withWorkCount(exercise, sets) : { ...exercise, sets }
  }), ...(flow ? { flow } : {}) }
}

export function finishExerciseNow(session: WorkoutSession, id: string, now: number, forecastCompleted = false): WorkoutSession {
  const flow = session.flow
  const updated = updateExercise(session, id, (exercise) => ({
    ...exercise,
    ...(forecastCompleted ? { finishedEarly: true as const } : {}),
    sets: exercise.sets.map((set) => set.status === 'pending' ? clearSetResult(set, 'skipped', now) : set),
  }))
  if (!flow) return updated
  const { setRun, ...other } = flow
  return { ...updated, selectedId: id, rest: null, flow: { ...other, review: id,
    exerciseTimes: { ...flow.exerciseTimes, [id]: Math.max(0, sessionDuration(session, now) - flow.exerciseAt) } } }
}

export interface GentleLoad { sets: number; percent: number; rest: number }

export function gentleLoad(session: WorkoutSession, options: GentleLoad): WorkoutSession {
  if (session.gentle || session.endedAt !== null) return session
  return { ...session, gentle: true, exercises: session.exercises.map((exercise) => {
    const weight = activeWorkWeight(exercise)
    const ratio = 1 - options.percent / 100
    const scaleWeight = (value: number) => Math.min(2000,
      Math.round((exercise.adjusted.kind === 'assisted' ? value / ratio : value * ratio) * 1000) / 1000)
    const adjusted = exercise.adjusted.workGoals ? { ...exercise, sets: exercise.sets.map(set =>
      set.kind === 'work' && set.status === 'pending' && set.target.weight !== undefined &&
      set.id !== session.flow?.setRun?.id && !Object.values(set.draft).some(Boolean)
        ? { ...set, target: { ...set.target, weight: scaleWeight(set.target.weight) } } : set) }
      : weight === undefined ? exercise : withWorkingWeight(exercise, scaleWeight(weight))
    const pending = adjusted.sets.filter((set) => set.kind === 'work' && set.status === 'pending' &&
      set.id !== session.flow?.setRun?.id && !Object.values(set.draft).some(Boolean))
    const remove = new Set(pending.slice(Math.max(1, pending.length - options.sets)).map((set) => set.id))
    const remaining = withWorkCount(adjusted, adjusted.sets.filter(set => !remove.has(set.id)))
    return { ...remaining, beforeGentle:{sets:exercise.sets, rest:exercise.adjusted.restSeconds, removed:[...remove], ...(weight === undefined ? {} : {weight})}, adjusted: {
      ...remaining.adjusted, restSeconds: Math.min(3600, remaining.adjusted.restSeconds + options.rest),
    } }
  }) }
}

export function changeStageLength(session: WorkoutSession, phase: Exclude<Phase, 'strength'>, seconds: number, id: string, itemId?: string) {
  const flow = session.flow
  if (!flow || flow.times[phase] !== undefined) return session
  const plan = { ...flow.plan }
  if (phase === 'cardio') plan.cardio = { name: 'Кардио', ...plan.cardio, seconds: Math.min(36000, seconds) }
  else {
    const list = plan[phase] ?? []
    const item = list.find((entry) => entry.id === itemId)
    const amount = Math.min(3600, seconds)
    plan[phase] = item ? list.map((entry) => entry.id === item.id ? { ...entry, amount } : entry)
      : [...list, { id, name: phase === 'warmup' ? 'Разминка' : 'Заминка', kind: 'timer', amount }]
  }
  const order = phaseOrder.indexOf(phase)
  const current = phaseOrder.indexOf(flow.phase)
  if (order < current && sessionDuration(session, Date.now()) > 0) return session
  const transition = flow.transition ? presentPhases(plan, session.exercises.length > 0)[presentPhases(plan, session.exercises.length > 0).indexOf(flow.phase) + 1] : undefined
  return { ...session, initialStages: session.initialStages ?? flow.plan,
    flow: { ...flow, plan, ...(transition ? { transition } : {}) } }
}

export function remainingTraining(session: WorkoutSession, now: number) {
  const active = sessionDuration(session, now)
  const flow = session.flow
  const exercises = session.exercises.filter((exercise) => !exercise.skipped && exercise.sets.some((set) => set.status === 'pending'))
  let work = 0
  let warmup = 0
  let seconds = session.rest ? Math.ceil(remainingRest(session.rest, now) / 1000) : 0
  for (const exercise of exercises) {
    const pending = exercise.sets.filter((set) => set.status === 'pending')
    seconds += Math.max(0, pending.length - 1) * exercise.adjusted.restSeconds
    for (const set of pending) {
      if (set.kind === 'work') work++; else warmup++
      const target = set.target.seconds ?? (set.target.goalReps ?? set.target.minReps ?? 0) *
        ('secondsPerRep' in exercise.adjusted ? exercise.adjusted.secondsPerRep : 0)
      const spent = flow?.setRun?.id === set.id ? (flow.setRun.elapsed ?? Math.max(0, active - flow.setRun.at)) / 1000 : 0
      seconds += Math.ceil(Math.max(0, target - spent))
    }
  }
  if (flow) {
    for (const phase of ['warmup', 'cooldown'] as const) {
      if (flow.times[phase] !== undefined) continue
      for (const item of flow.plan[phase] ?? []) {
        if (flow.warmupDone.includes(item.id)) continue
        if (item.kind === 'timer') seconds += Math.ceil(Math.max(0, (item.amount ?? 0) -
          (flow.warmupRun?.id === item.id ? (active - flow.warmupRun.at) / 1000 : 0)))
      }
    }
    if (flow.plan.cardio && flow.times.cardio === undefined) seconds += Math.ceil(Math.max(0, flow.plan.cardio.seconds - cardioTime(flow, active) / 1000))
  }
  const resolved = session.exercises.flatMap((entry) => entry.sets)
    .filter((set) => set.status !== 'pending').length
  const progress = resolved + work + warmup ? Math.round(resolved / (resolved + work + warmup) * 100) : 0
  return { exercises: exercises.length, work, warmup, seconds, progress }
}

export function removableSet(session: WorkoutSession, set: SessionSet) {
  return set.status === 'pending' && session.flow?.setRun?.id !== set.id && !Object.values(set.draft).some(Boolean)
}

export function restoreGentle(session: WorkoutSession): WorkoutSession {
  if (!session.gentle || !session.exercises.some(e => e.beforeGentle) || !canRestoreGentle(session)) return session
  const {gentle, ...normal} = session
  return {...normal, exercises: session.exercises.map(exercise => {
    const {beforeGentle, ...current} = exercise
    if (!beforeGentle) return exercise
    const byId = new Map(current.sets.map(s => [s.id,s]))
    const sets = beforeGentle.sets.flatMap(original => {
      const live = byId.get(original.id)
      if (!live) return beforeGentle.removed.includes(original.id) ? [original] : []
      byId.delete(original.id)
      return [removableSet(session,live) ? {...live,target:original.target} : live]
    })
    const restored = { ...current, ...(beforeGentle.weight !== undefined ? { workingWeight: beforeGentle.weight } : {}),
      adjusted: { ...current.adjusted, restSeconds: beforeGentle.rest } }
    return withWorkCount(restored, [...sets, ...byId.values()])
  })}
}

export function removeStageItem(session: WorkoutSession, stage: 'warmup'|'cooldown'|'cardio', id?:string) {
  const flow = session.flow
  if (!flow || flow.times[stage] !== undefined || (id && (flow.warmupDone.includes(id) || flow.warmupRun?.id === id))) return session
  const plan = {...flow.plan}
  if (stage === 'cardio') {
    if (flow.cardioMs || flow.cardioAt !== undefined) return session
    delete plan.cardio
  } else plan[stage] = (plan[stage] ?? []).filter(item => item.id !== id)
  const remaining = presentPhases(plan,session.exercises.length > 0)
  if (!remaining.length) return session
  const {transition,...state} = flow
  const current = remaining.includes(flow.phase) ? flow.phase : remaining.find(p => phaseOrder.indexOf(p) > phaseOrder.indexOf(flow.phase))
  if (!current) return session
  const next = transition && current === flow.phase ? remaining[remaining.indexOf(current)+1] : undefined
  return {...session, initialStages:session.initialStages ?? flow.plan, flow:{...state,plan,phase:current,
    since:current === flow.phase ? flow.since : sessionDuration(session,Date.now()), ...(next ? {transition:next} : {})}}
}
