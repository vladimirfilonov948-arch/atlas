import type { TrainingRole } from './programPresets'
import { dayNumber } from './dates'
import { forecastProgression, oracleModelVersion } from './guidedProgression'
import { applyLoad, baseLoad, defaultPolicy, loadFromWorkGoals, progressionBasis, progressionEvidence, progressionKey, sourceProgramBasis, targetsEqual } from './progression'
import { parsePrescription, workGoalsFor } from './workouts'
import { confirmedWorkGoal, goalFromTarget } from './workProgression'
import { workoutDate } from './sessions'
import type { ProgressionChange, ProgressionLoad, ProgressionRecord, ProgressionState } from './progression'
import type { SessionExercise, WorkoutSession } from './sessions'
import type { Equipment, Exercise, Prescription, WorkGoal, WorkoutTemplate } from './workouts'

export interface MemoryRequest {
  key: string
  exerciseId: string
  prescription: Prescription
  role?: TrainingRole
  templateId?: string
  positionId?: string
  cycleId?: string
  destinationId?: string
  date?: string
}

export interface MemoryChoice {
  request: MemoryRequest
  candidate: string
  signature: string
  replace?: true
  equipmentChecked?: true
}

type MemoryMode = 'continue' | 'adapt'
type Source = { session: WorkoutSession; exercise: SessionExercise; date: string; equipment: Equipment | undefined }
type Destination = { equipment?: Equipment; archived: boolean }
export type MemoryData = {
  sessions: WorkoutSession[]
  templates: WorkoutTemplate[]
  states: ProgressionState[]
  records: ProgressionRecord[]
  journal: ProgressionChange[]
  library: Exercise[]
}

export function memoryEvidence(session: WorkoutSession, exercise: SessionExercise) {
  return JSON.stringify([workoutDate(session), session.endedAt, session.gentle, session.carryChanges, session.week,
    exercise.equipment, exercise.base, exercise.adjusted, progressionEvidence(exercise, true),
    exercise.sets.filter(({ kind }) => kind === 'work').map(({ id, target, status, actual }) =>
      [id, target, status, actual?.weight, actual?.reps, actual?.seconds, actual?.pain, actual?.rir, actual?.technique]), ...(exercise.role ? [exercise.role] : [])])
}

function calendarDate(session: WorkoutSession, zone: string) {
  if (session.date) return session.date
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return parts.format(session.startedAt)
}

function facts({ session, exercise }: Source) {
  return exercise.sets.filter(({ kind, status, actual }) => kind === 'work' && status === 'done' && actual)
    .map(({ id, target, actual }) => ({ id, target, actual: actual!, provisional: session.endedAt === null }))
}

function verifiedWorkingFacts(source: Source) {
  const { session, exercise } = source
  const sets = facts(source)
  if (session.endedAt === null || session.gentle || session.carryChanges === false || exercise.skipped || exercise.finishedEarly ||
    sets.length !== exercise.adjusted.workSets || sets.length !== exercise.sets.filter(({ kind }) => kind === 'work').length ||
    !sets.length || session.week?.type === 'light' || session.week && (session.week.factors.setFactor !== 1 ||
      'baseWeight' in exercise.base && session.week.factors.weightFactor !== 1) ||
    sets.some(({ actual, target }) => actual.pain || actual.technique === 'poor' || actual.technique === 'fair' ||
      (actual.rir !== undefined && actual.rir < (target.rir ?? 0)))) return
  const plan = exercise.base
  const goals = sets.flatMap<WorkGoal>(({ actual, target }) => {
    const fact = confirmedWorkGoal(plan, actual)
    if (!fact) return []
    if (fact.seconds !== undefined) {
      const expected = goalFromTarget(plan, target).seconds!
      return fact.seconds >= expected ? [{ seconds: expected }] : []
    }
    return [fact]
  })
  return goals.length === sets.length ? loadFromWorkGoals(plan, goals) : undefined
}

function sameMethod(a: Prescription, b: Prescription) {
  if (a.kind === 'timed' && b.kind === 'timed') return a.progression === b.progression && a.durationStep === b.durationStep
  return 'minReps' in a && 'minReps' in b && a.progression === b.progression && a.method === b.method &&
    a.tempo === b.tempo && a.secondsPerRep === b.secondsPerRep && a.minReps === b.minReps &&
    a.maxReps === b.maxReps && a.rir === b.rir
}

function loadRows(load: ProgressionLoad, plan: Prescription): WorkGoal[] {
  if (load.workGoals) return load.workGoals
  if (plan.kind === 'timed') return load.seconds === undefined ? [] :
    Array.from({ length: load.workSets ?? plan.workSets }, () => ({ seconds: load.seconds! }))
  if (!load.reps?.length || 'baseWeight' in plan && load.weight === undefined) return []
  return load.reps.map(reps => ({ reps, ...(load.weight === undefined ? {} : { weight: load.weight }) }))
}

function fitLoad(source: Prescription, target: Prescription, load: ProgressionLoad, exact: boolean) {
  if (source.kind !== target.kind) return
  const physical = 'baseWeight' in source && 'baseWeight' in target
  if (physical && source.weightBasis !== target.weightBasis) return
  const sourceRows = loadRows(load, source)
  if (!sourceRows.length || exact && sourceRows.length !== target.workSets) return
  const baseline = workGoalsFor(target)
  const rows = Array.from({ length: target.workSets }, (_, index): WorkGoal => {
    const row = sourceRows[index]
    if (!row) return baseline[index]!
    if (target.kind === 'timed') return row
    if (row.reps === undefined || !exact && row.reps < target.minReps) throw new Error('В источнике не достигнут минимум повторений.')
    let weight = row.weight
    if (physical && weight !== undefined && source.unit !== target.unit) {
      const converted = weight * (source.unit === 'lb' ? 0.45359237 : 1 / 0.45359237)
      const steps = converted / target.weightStep
      weight = Number(((target.kind === 'assisted' ? Math.ceil(steps - 1e-8) : Math.floor(steps + 1e-8)) * target.weightStep).toFixed(9))
    }
    return { reps: exact ? row.reps : Math.min(target.maxReps, row.reps), ...(weight === undefined ? {} : { weight }) }
  })
  const proposal = applyLoad(target, loadFromWorkGoals(target, rows), defaultPolicy)
  return { ...proposal, plan: parsePrescription(proposal.plan) }
}

function compatibleLoad(source: Prescription, target: Prescription, load: ProgressionLoad, exact: boolean) {
  try {
    return fitLoad(source, target, load, exact)
  } catch {
    return undefined
  }
}

function workingContextMatches(source: Source, request: MemoryRequest, target: Destination, count: number) {
  const { exercise } = source
  const plan = request.prescription
  return !!source.equipment && source.equipment === target.equipment &&
    exercise.role === request.role && count === plan.workSets && sameMethod(exercise.base, plan) &&
    (!('baseWeight' in exercise.base) || ('baseWeight' in plan && exercise.base.unit === plan.unit &&
      exercise.base.weightBasis === plan.weightBasis && exercise.base.weightStep === plan.weightStep))
}

function appliedLoad(load: ProgressionLoad, plan: Prescription) {
  return JSON.stringify([plan.kind, load.unit, load.weightBasis, loadRows(load, plan).map(({ weight, reps, seconds }) => [weight, reps, seconds])])
}

function checkedGoal(source: Source, row: ProgressionRecord, data: MemoryData) {
  const { session, exercise } = source
  const includeWarmup = !!row.recommendation.proposed.warmupGoals
  const confirmedDoubleReps = exercise.base.progression === 'double' && row.recommendation.kind === 'reps'
  if (row.status !== 'accepted' || row.needsReview || row.sourceDeleted || !row.applied ||
    session.endedAt !== row.sourceEndedAt || row.sourceId !== row.recommendation.sourceSessionId ||
    row.templateId !== session.templateId || row.positionId !== exercise.origin?.positionId ||
    row.basis !== sourceProgramBasis(exercise) || row.generation !== exercise.origin?.generation ||
    row.evidence !== progressionEvidence(exercise, includeWarmup, row.modelVersion === oracleModelVersion) || !verifiedWorkingFacts(source)) return
  const forecast = forecastProgression(session, exercise)
  const revisedCount = row.applied.workSets
  const verifiedMatrix = !!row.applied.workGoals && row.modelVersion === oracleModelVersion && forecast.status === 'final'
  if (verifiedMatrix && row.applied.workGoals) {
    const projection = loadFromWorkGoals(exercise.base, row.applied.workGoals)
    if (row.applied.weight !== projection.weight || row.applied.seconds !== projection.seconds ||
      JSON.stringify(row.applied.reps) !== JSON.stringify(projection.reps)) return
  }
  if (includeWarmup && !verifiedMatrix) return
  const legacyWeight = exercise.origin?.required[0]?.target.weight
  if (!verifiedMatrix && (revisedCount !== undefined || exercise.sets.some(({ id, kind, target, actual }) =>
    kind === 'work' && (!exercise.origin?.required.some((required) => required.id === id && targetsEqual(required.target, target, confirmedDoubleReps)) ||
      actual?.weight !== target.weight || actual?.weight !== legacyWeight)))) return
  const latest = data.journal.filter((entry) => entry.templateId === row.templateId && entry.positionId === row.positionId && (!entry.memory || entry.memory.scope === 'template'))
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))[0]
  const item = data.templates.find(({ id }) => id === row.templateId)?.items.find(({ id }) => id === row.positionId)
  const state = data.states.find(({ id }) => id === progressionKey(row.templateId, row.positionId))
  if (!item || item.exerciseId !== exercise.exerciseId || (state && (state.exerciseId !== exercise.exerciseId ||
    state.basis !== progressionBasis(item.prescription))) || (row.auto && row.auto !== state?.generation)) return
  const rec = verifiedMatrix ? forecast.recommendation : row.recommendation
  if (rec.kind !== 'hold' && rec.kind !== 'increase' && rec.kind !== 'reps' && rec.kind !== 'manual') return
  const proposed = rec.kind === 'hold' ? rec.current : rec.proposed
  if (proposed.workSets !== revisedCount || (revisedCount !== undefined && revisedCount !== item.prescription.workSets) ||
    appliedLoad(row.applied, exercise.base) !== appliedLoad(proposed, exercise.base) ||
    appliedLoad(row.applied, item.prescription) !== appliedLoad(baseLoad(item.prescription, state?.reps), item.prescription)) return
  if (rec.kind === 'hold') {
    if (state?.generation !== row.generation) return
  } else if (!state || state.generation === row.generation || !latest || latest.sessionId !== session.id ||
    latest.source !== 'recommendation' || latest.after.workSets !== revisedCount || appliedLoad(latest.after, item.prescription) !== appliedLoad(row.applied, item.prescription)) return
  return row.applied
}

export function readExerciseMemory(request: MemoryRequest, data: MemoryData, today: string, zone: string,
  snapshotEquipment: (exercise: SessionExercise) => Equipment | undefined = (exercise) => exercise.equipment) {
  const destination = data.library.find(({ id }) => id === request.exerciseId)
  const sources: Source[] = data.sessions.flatMap(session => session.exercises.flatMap(exercise => exercise.exerciseId === request.exerciseId
    ? [{ session, exercise, date: calendarDate(session, zone), equipment: snapshotEquipment(exercise) }]
    : []))
  sources.sort((a, b) => b.date.localeCompare(a.date) || b.session.startedAt - a.session.startedAt ||
    a.session.id.localeCompare(b.session.id) || a.exercise.id.localeCompare(b.exercise.id))
  const sourceKey = (source: Source) => JSON.stringify([source.session.id, source.exercise.id])
  const bySource = new Map(sources.map(source => [sourceKey(source), source]))
  const records = data.records.filter(({ exerciseId }) => exerciseId === request.exerciseId)
  const acceptedRecords = records.flatMap(row => {
    const source = bySource.get(JSON.stringify([row.sourceId, row.sourceExerciseId]))
    const goal = source && checkedGoal(source, row, data)
    return source && goal ? [{ source, goal, row }] : []
  })
  const acceptedIds = new Set(acceptedRecords.map(({ row }) => row.id))
  const transferred = data.journal.flatMap(row => {
    const link = row.memory
    if (row.exerciseId !== request.exerciseId || row.source !== 'recommendation' ||
      link?.candidate !== 'transfer:' + oracleModelVersion) return []
    const source = bySource.get(JSON.stringify([row.sessionId, link.sourceExerciseId]))
    if (!source || source.exercise.origin || !verifiedWorkingFacts(source) ||
      memoryEvidence(source.session, source.exercise) !== link.evidence) return []
    const { recommendation, status } = forecastProgression(source.session, source.exercise)
    if (status !== 'final' || appliedLoad(row.after, source.exercise.base) !== appliedLoad(recommendation.proposed, source.exercise.base)) return []
    return [{ source, goal: row.after, row }]
  })
  const accepted = [...acceptedRecords, ...transferred]
  const recordedGoals = records.flatMap(row => {
    const source = bySource.get(JSON.stringify([row.sourceId, row.sourceExerciseId]))
    if ((row.modelVersion !== oracleModelVersion && !acceptedIds.has(row.id)) || !source || row.status !== 'accepted' || row.needsReview || row.sourceDeleted || !row.applied ||
      source.session.endedAt !== row.sourceEndedAt ||
      progressionEvidence(source.exercise, !!row.recommendation.proposed.warmupGoals, row.modelVersion === oracleModelVersion) !== row.evidence) return []
    return [{ id: row.id, date: source.date, sessionId: source.session.id, sessionExerciseId: source.exercise.id,
      load: row.applied, plan: source.exercise.base, program: row.templateName }]
  })
  for (const { source, goal, row } of transferred) recordedGoals.push({
    id: row.id, date: source.date, sessionId: source.session.id, sessionExerciseId: source.exercise.id,
    load: goal, plan: source.exercise.base, program: row.templateName,
  })
  const history = sources.flatMap(source => {
    const work = facts(source)
    return work.length ? [{ key: sourceKey(source), sessionId: source.session.id, date: source.date, program: source.session.name,
      cycle: source.session.week?.cycleName, plan: source.exercise.base, equipment: source.equipment, role: source.exercise.role, sets: work }] : []
  })
  const review = records.filter(row => !acceptedIds.has(row.id))
  const unverified = data.journal.filter(row => row.exerciseId === request.exerciseId &&
    !accepted.some(({ source, row: valid }) => valid.id === row.id || source.session.id === row.sessionId && valid.positionId === row.positionId))
  const decisions = [...review.map(row => ({ id: row.id, program: row.templateName, at: row.sourceEndedAt, load: row.applied,
    status: row.status === 'rejected' ? 'Отклонено' : row.status === 'pending' && !row.needsReview ? 'Ожидает подтверждения' : 'Требует проверки' })),
    ...unverified.map(row => {
      const memory = row.memory
      const source = memory && bySource.get(JSON.stringify([row.sessionId, memory.sourceExerciseId]))
      const valid = source && memoryEvidence(source.session, source.exercise) === memory.evidence &&
        (memory.candidate.startsWith('fact:') || accepted.some(entry => 'goal:' + entry.row.id === memory.candidate))
      return { id: row.id, program: row.templateName, at: row.at, load: row.after,
        status: valid ? 'Решение MEMORY' : 'Требует проверки' }
    })]
  if (!destination || destination.archived) return { history, decisions, recordedGoals, candidates: [], reason: 'Упражнение недоступно для наследования.' }

  const compatible = (source: Source) => source.exercise.base.kind === request.prescription.kind &&
    (!source.equipment || !destination.equipment || source.equipment === destination.equipment)
  const rank = ({ session, exercise }: Source) => Number(exercise.role === request.role) * 2 +
    Number(session.templateId === request.templateId && exercise.origin?.positionId === request.positionId)
  const reference = request.date ?? today
  const acceptedCandidates = accepted.filter(({ source }) => source.date <= reference && compatible(source))
    .sort((a, b) => rank(b.source) - rank(a.source) || b.source.date.localeCompare(a.source.date) ||
      b.source.session.startedAt - a.source.session.startedAt || a.row.id.localeCompare(b.row.id))
    .flatMap(({ source, goal, row }) => {
      const fit = compatibleLoad(source.exercise.base, request.prescription, goal, false)
      return fit ? [{ source, goal, fit, id: 'goal:' + row.id, accepted: true }] : []
    })
  const distinct = new Map<string, typeof acceptedCandidates[number]>()
  for (const candidate of acceptedCandidates) {
    const value = appliedLoad(candidate.goal, candidate.source.exercise.base)
    if (!distinct.has(value)) distinct.set(value, candidate)
  }
  const choices = [...distinct.values()]
  if (!choices.length) {
    for (const source of [...sources].sort((a, b) => rank(b) - rank(a))) {
      if (!compatible(source) || source.date > reference) continue
      const goal = verifiedWorkingFacts(source)
      const fit = goal && compatibleLoad(source.exercise.base, request.prescription, goal, false)
      if (goal && fit) { choices.push({ source, goal, fit, id: 'fact:' + sourceKey(source), accepted: false }); break }
    }
  }
  const candidates = choices.map(({ source, goal, id, accepted, fit }) => {
    const sourceCount = goal.workSets ?? source.exercise.base.workSets
    const latest = accepted ? sources.find(other => other.date <= reference && other.date >= source.date &&
      other.session.templateId === source.session.templateId && other.exercise.origin?.positionId === source.exercise.origin?.positionId &&
      other.exercise.role === source.exercise.role && other.equipment === source.equipment && sameMethod(other.exercise.base, source.exercise.base) &&
      other.exercise.base.workSets === sourceCount &&
      verifiedWorkingFacts(other) && appliedLoad(baseLoad(other.exercise.base), other.exercise.base) === appliedLoad(baseLoad(fit.plan), fit.plan))
      : undefined
    const age = dayNumber(reference) - dayNumber(latest?.date ?? source.date)
    const needsEquipmentCheck = !source.equipment || !destination.equipment ||
      source.equipment === 'machine' || source.equipment === 'cable'
    const exact = accepted && !needsEquipmentCheck && choices.length === 1 && age <= 180 && workingContextMatches(source, request, destination, sourceCount) &&
      !!compatibleLoad(source.exercise.base, request.prescription, goal, true)
    const mode: MemoryMode = exact ? 'continue' : 'adapt'
    const reason = exact ? 'Проверенная цель и совпадающие параметры.' : choices.length > 1 ? 'Есть несколько действующих целей.'
      : age > 180 ? 'С последнего сопоставимого выполнения прошло больше 180 дней.'
      : needsEquipmentCheck ? 'Проверьте, что оборудование и вариант упражнения совпадают.'
      : source.exercise.role !== request.role ? 'Роль в исходной позиции отличается или не указана.'
      : !accepted ? 'Нагрузка взята из выполненных рабочих подходов.' : 'Параметры позиции отличаются.'
    return { id, mode, reason, needsEquipmentCheck, date: source.date, program: source.session.name, cycle: source.session.week?.cycleName,
      sourceRole: source.exercise.role, sourcePlan: source.exercise.base, sourceLoad: goal, plan: fit.plan, reps: fit.reps, sessionId: source.session.id,
      sessionExerciseId: source.exercise.id, evidence: memoryEvidence(source.session, source.exercise),
      signature: JSON.stringify([id, mode, request.key, request.exerciseId, request.prescription, request.templateId,
        request.positionId, request.cycleId, request.destinationId, request.date, request.role, destination.equipment, source.session.revision, latest?.session.id, latest?.session.revision,
        memoryEvidence(source.session, source.exercise), fit.plan, fit.reps]) }
  })
  return {
    history, decisions, recordedGoals, candidates, reason: candidates.length ? undefined :
      history.length ? 'Проверьте историю и задайте параметры вручную.' : 'Подтверждённых подходов пока нет.',
  }
}

export type MemoryView = ReturnType<typeof readExerciseMemory>
export type MemoryCandidate = MemoryView['candidates'][number]
