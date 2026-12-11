import { protectTargetFields } from '../domain/programPresets'
import { memoryEvidence } from '../domain/memory'
import { workoutDate } from '../domain/sessions'
import { comparableKey, exerciseHistory, isEarlierCompleted, previousExerciseResult } from '../domain/analytics'
import { comparablePerformance, forecastProgression, oracleDecisionToken, oracleModelVersion } from '../domain/guidedProgression'
import {
  applyLoad, applySessionGoal, baseLoad, defaultPolicy, loadFromWorkGoals, parsePolicy,
  progressionBasis, progressionEvidence, progressionKey, sourceProgramBasis,
} from '../domain/progression'
import type {
  ProgressionChange, ProgressionLoad, ProgressionPolicy, ProgressionRecord, ProgressionState,
} from '../domain/progression'
import type { SessionExercise, WorkoutSession } from '../domain/sessions'
import type { Prescription, WorkoutItem, WorkoutTemplate } from '../domain/workouts'
import type { AtlasDatabase } from './database'
import { AtlasDataError } from './model'

export interface ProgressionDecision {
  id: string
  action: 'accept' | 'reject'
  override?: ProgressionLoad
  expected?: string
}

function sameWarmup(a: Prescription, b: Prescription) {
  return a.warmupSets === b.warmupSets && a.warmupSetSeconds === b.warmupSetSeconds &&
    JSON.stringify(a.warmupGoals) === JSON.stringify(b.warmupGoals)
}

function canApplyAssistantGoal(forecast: ReturnType<typeof forecastProgression>) {
  const { status, recommendation, analysis } = forecast
  if (status !== 'final' || !['reps', 'increase', 'hold'].includes(recommendation.kind) ||
    analysis.context.progression === 'manual' || recommendation.warnings.length ||
    analysis.work.some(row => row.status !== 'done' || !row.actual || !row.initialTarget) ||
    recommendation.proposed.workSets !== undefined || analysis.automaticBlockers.includes('local-exercise') ||
    analysis.automaticBlockers.includes('planned-override')) return false
  // An explicit step of weight still requires the position's permission. Rep goals may reuse a weight the athlete actually recorded.
  return recommendation.kind !== 'increase' || analysis.context.kind === 'timed' || analysis.context.policy.autoWeight === true
}

export class ProgressionStore {
  constructor(private readonly db: AtlasDatabase, private readonly createId: () => string) {}

  get tables() { return [this.db.progressionStates, this.db.progressionRecords, this.db.progressionHistory] }

  async templateChanged(previous: WorkoutTemplate, next?: WorkoutTemplate) {
    const items = new Map(next?.items.map((item) => [item.id, item]))
    for (const before of previous.items) {
      const after = items.get(before.id)
      const key = progressionKey(previous.id, before.id)
      if (!after || before.exerciseId !== after.exerciseId) {
        await this.db.progressionStates.delete(key)
        await this.markPosition(previous.id, before.id)
      } else if (progressionBasis(before.prescription) !== progressionBasis(after.prescription)) {
        const state = await this.db.progressionStates.get(key)
        const policy = state?.policy ?? defaultPolicy
        const tuned = after.prescription.kind === 'timed' ? {
          ...policy,
          minSeconds: Math.min(policy.minSeconds, after.prescription.durationSeconds),
          maxSeconds: Math.max(policy.maxSeconds, after.prescription.durationSeconds),
        } : policy
        await this.setState(previous.id, after, tuned)
        await this.markPosition(previous.id, before.id)
        const oldLoad = baseLoad(before.prescription, state?.reps)
        const newLoad = baseLoad(after.prescription)
        if (JSON.stringify(oldLoad) !== JSON.stringify(newLoad)) {
          await this.addHistory(next ?? previous, after, oldLoad, newLoad, 'Изменение в редакторе шаблона.', 'manual')
        }
      } else if (!sameWarmup(before.prescription, after.prescription)) {
        await this.markPosition(previous.id, before.id, true)
      }
    }
  }

  private markPosition(templateId: string, positionId: string, warmupOnly = false) {
    return this.db.progressionRecords.where('[templateId+positionId]').equals([templateId, positionId])
      .filter((row) => (row.status === 'pending' || row.status === 'review') && (!warmupOnly || !!row.recommendation.proposed.warmupGoals))
      .modify({ status: 'review', needsReview: true })
  }

  private async addHistory(
    template: WorkoutTemplate, item: WorkoutItem, before: ProgressionLoad, after: ProgressionLoad,
    reason: string, source: ProgressionChange['source'], sessionId?: string, memory?: ProgressionChange['memory'],
  ) {
    const exercise = await this.db.exercises.get(item.exerciseId)
    await this.db.progressionHistory.add({
      id: this.createId(), templateId: template.id, positionId: item.id, exerciseId: item.exerciseId,
      exerciseName: exercise?.name ?? 'Упражнение', templateName: template.name, at: Date.now(),
      before, after, reason, source, ...(sessionId !== undefined ? { sessionId } : {}), ...(memory ? { memory } : {}),
    })
  }

  private async setState(templateId: string, item: WorkoutItem, policy: ProgressionPolicy, reps?: number[]) {
    const generation = this.createId()
    await this.db.progressionStates.put({
      id: progressionKey(templateId, item.id), templateId, positionId: item.id, exerciseId: item.exerciseId,
      policy, generation, basis: progressionBasis(item.prescription), ...(reps ? { reps } : {}),
    })
    return generation
  }

  async recordExerciseTransfer(session: WorkoutSession, exercise: SessionExercise, template: WorkoutTemplate,
    item: WorkoutItem, reps: number[] | undefined, scope: 'next' | 'program', destinationId: string) {
    if (scope === 'program') await this.setState(template.id, item, defaultPolicy, reps)
    await this.addHistory(template, item, baseLoad(exercise.base), { ...baseLoad(item.prescription, reps),
      ...(item.prescription.workSets !== exercise.base.workSets ? { workSets: item.prescription.workSets } : {}),
      ...(item.prescription.warmupGoals ? { warmupGoals: item.prescription.warmupGoals } : {}) },
      scope === 'next' ? 'Цель перенесена в следующее занятие.' : 'Упражнение с целью добавлено в программу.',
      'recommendation', session.id, {
        candidate: 'transfer:' + oracleModelVersion, sourceExerciseId: exercise.id,
        evidence: memoryEvidence(session, exercise), scope: scope === 'next' ? 'plan' : 'template', destinationId,
      })
  }

  async adoptMemory(templateId: string, item: WorkoutItem, reps?: number[]) {
    const old = await this.db.progressionStates.get(progressionKey(templateId, item.id))
    await this.setState(templateId, item, old?.policy ?? defaultPolicy, reps)
    await this.markPosition(templateId, item.id)
  }

  private makeRecord(session: WorkoutSession, exercise: SessionExercise): ProgressionRecord | undefined {
    if (session.endedAt === null || !exercise.origin) return
    const { positionId, generation } = exercise.origin
    const { recommendation, evidence } = forecastProgression(session, exercise, exercise.origin.programBasis === undefined)
    return {
      id: progressionKey(session.id, exercise.id), templateId: session.templateId, positionId,
      exerciseId: exercise.exerciseId, exerciseName: exercise.name, templateName: session.name,
      sourceId: session.id, sourceExerciseId: exercise.id, sourceEndedAt: session.endedAt, sourceStartedAt: session.startedAt,
      evidence: evidence.signature, modelVersion: evidence.modelVersion, basis: sourceProgramBasis(exercise),
      ...(generation !== undefined ? { generation } : {}),
      recommendation, status: 'pending', needsReview: false, sourceDeleted: false,
    }
  }

  async recordRecovered(session: WorkoutSession, recovered: SessionExercise[]) {
    const [existing, changes] = await Promise.all([
      this.db.progressionRecords.where('sourceId').equals(session.id).toArray(),
      this.db.progressionHistory.filter(row => row.sessionId === session.id).toArray(),
    ])
    const rows = recovered.flatMap(exercise => {
      const row = this.makeRecord(session, exercise)
      return row && !existing.some(record => record.sourceExerciseId === exercise.id || record.positionId === row.positionId) &&
        !changes.some(change => change.positionId === row.positionId || change.memory?.sourceExerciseId === exercise.id) ? [row] : []
    })
    if (rows.length) await this.db.progressionRecords.bulkAdd(rows)
  }

  async sessionSaved(before: WorkoutSession, after: WorkoutSession, mode: 'legacy' | 'assistant' | 'manual' = 'legacy') {
    if (after.endedAt === null) return
    if (before.endedAt === null) {
      const rows = after.exercises.flatMap((item) => {
        const row = this.makeRecord(after, item)
        return row ? [row] : []
      })
      if (rows.length) await this.db.progressionRecords.bulkAdd(rows)
      if (mode === 'manual') return
      for (const row of rows) {
        const { item, state } = await this.position(row.templateId, row.positionId)
        const exercise = after.exercises.find((entry) => entry.id === row.sourceExerciseId)
        if (item && exercise && this.matches(row, item, state) &&
          (!row.recommendation.proposed.warmupGoals || sameWarmup(item.prescription, exercise.base))) {
          const forecast = forecastProgression(after, exercise)
          if (mode === 'assistant' ? canApplyAssistantGoal(forecast) : forecast.canAutoApply) {
            await this.decide([{ id: row.id, action: 'accept' }], mode === 'assistant' ? 'assistant' : true)
          }
        }
      }
      return
    }
    const exercises = new Map(after.exercises.map((item) => [item.id, item]))
    const records = await this.db.progressionRecords.where('sourceId').equals(after.id).toArray()
    for (const row of records) {
      const exercise = exercises.get(row.sourceExerciseId)
      if (workoutDate(before) === workoutDate(after) && exercise &&
        progressionEvidence(exercise, !!row.recommendation.proposed.warmupGoals, row.modelVersion === oracleModelVersion) === row.evidence) continue
      await this.db.progressionRecords.update(row.id, {
        needsReview: true, ...(row.status === 'pending' ? { status: 'review' } : {}),
      })
    }
  }

  async sessionDeleted(id: string) {
    await this.db.progressionRecords.where('sourceId').equals(id).modify((row) => {
      row.sourceDeleted = true
      row.needsReview = true
      if (row.status === 'pending') row.status = 'review'
    })
  }

  private async position(templateId: string, positionId: string) {
    const template = await this.db.templates.get(templateId)
    const item = template?.items.find((entry) => entry.id === positionId)
    const state = await this.db.progressionStates.get(progressionKey(templateId, positionId))
    return { template, item, state }
  }

  private matches(row: ProgressionRecord, item: WorkoutItem | undefined, state: ProgressionState | undefined) {
    return !!item && item.exerciseId === row.exerciseId && progressionBasis(item.prescription) === row.basis &&
      state?.generation === row.generation
  }

  async forSession(session: WorkoutSession) {
    const rows = await this.db.progressionRecords.where('sourceId').equals(session.id).toArray()
    const active = await this.db.sessions.get({ activeKey: 'current' })
    const byExercise = new Map(rows.map((row) => [row.sourceExerciseId, row]))
    const previousSessions = session.exercises.length ? await this.db.sessions.filter(row => isEarlierCompleted(row, session)).toArray() : []
    previousSessions.sort((a, b) => workoutDate(b).localeCompare(workoutDate(a)) || b.startedAt - a.startedAt)
    const history = exerciseHistory(previousSessions)
    return Promise.all(session.exercises.map(async (exercise) => {
      const row = byExercise.get(exercise.id)
      const historical = previousExerciseResult(history, session, exercise.exerciseId)
      const amounts = historical && comparablePerformance(session, exercise, historical.session, historical.exercise)
      const previous = historical && amounts && { ...amounts, delta: amounts.current - amounts.previous,
        percent: amounts.previous > 0 ? (amounts.current - amounts.previous) * 100 / amounts.previous : undefined,
        startedAt: historical.session.startedAt, actual: historical.sets }
      const includeWarmup = row?.modelVersion === oracleModelVersion
        ? !!row.recommendation.proposed.warmupGoals : true
      const forecast = forecastProgression(session, exercise, includeWarmup)
      const analysis = { ...forecast.analysis, historical, evidence: forecast.evidence, status: row?.status ?? forecast.status }
      if (!row) {
        const localGoal = !exercise.origin && forecast.status === 'final'
        return { exerciseId: exercise.id, recommendation: forecast.recommendation, available: false, previous, historical, analysis, decisionToken: undefined,
          localGoal, transferable: !active && localGoal }
      }
      const { item, state } = await this.position(row.templateId, row.positionId)
      const available = !row.sourceDeleted && !!item && this.matches(row, item, state) &&
        comparableKey(exercise) === comparableKey({ base: item.prescription }) &&
        (row.status !== 'pending' || !forecast.recommendation.proposed.warmupGoals || !!item && sameWarmup(item.prescription, exercise.base))
      const fresh = row.status === 'pending' && available && !row.needsReview &&
        progressionEvidence(exercise, !!row.recommendation.proposed.warmupGoals, row.modelVersion === oracleModelVersion) === row.evidence
      const recommendation = fresh ? forecast.recommendation : row.recommendation
      return { exerciseId: exercise.id, recommendation, record: row, available, previous, historical, analysis,
        decisionToken: fresh ? oracleDecisionToken(forecast) : undefined,
        target: item && item.exerciseId === exercise.exerciseId ? {
          ...baseLoad(item.prescription, state?.reps),
          ...(row.applied?.workSets !== undefined ? { workSets: item.prescription.workSets } : {}),
          ...(item.prescription.warmupGoals ? { warmupGoals: item.prescription.warmupGoals } : {}),
        } : undefined }
    }))
  }

  async decide(decisions: ProgressionDecision[], automatic: boolean | 'assistant' = false) {
    if (!decisions.length || new Set(decisions.map(({ id }) => id)).size !== decisions.length) {
      throw new AtlasDataError('Выберите разные рекомендации.')
    }
    for (const decision of decisions) {
      const row = await this.db.progressionRecords.get(decision.id)
      // Replaying the same decision cannot write another goal or another journal entry.
      if (row?.status === 'rejected' && decision.action === 'reject') continue
      if (row?.status === 'accepted' && decision.action === 'accept' && !row.needsReview && !row.sourceDeleted) {
        const override = decision.override
        const applied = row.applied
        if (!override || applied && Object.entries(override).every(([key, value]) =>
          JSON.stringify(value) === JSON.stringify(applied[key as keyof ProgressionLoad]))) continue
      }
      if (!row || (row.status !== 'pending' && row.status !== 'review')) throw new AtlasDataError('Рекомендация уже обработана.')
      if (decision.action === 'reject') {
        await this.db.progressionRecords.update(row.id, { status: 'rejected' })
        continue
      }
      if (row.status !== 'pending' || row.needsReview) throw new AtlasDataError('Рекомендация требует пересмотра.')
      const { template, item, state } = await this.position(row.templateId, row.positionId)
      if (!template || !item || !this.matches(row, item, state) || row.sourceDeleted) {
        throw new AtlasDataError('Позиция или её параметры уже изменились. Проверьте текущий шаблон.')
      }
      const session = await this.db.sessions.get(row.recommendation.sourceSessionId)
      const exercise = session?.exercises.find((entry) => entry.id === row.sourceExerciseId)
      const includeWarmup = !!row.recommendation.proposed.warmupGoals
      if (!session || session.endedAt !== row.sourceEndedAt || session.templateId !== row.templateId || !exercise ||
        exercise.exerciseId !== row.exerciseId || exercise.origin?.positionId !== row.positionId ||
        sourceProgramBasis(exercise) !== row.basis || comparableKey(exercise) !== comparableKey({ base: item.prescription }) ||
        (includeWarmup && !sameWarmup(item.prescription, exercise.base)) ||
        progressionEvidence(exercise, includeWarmup, row.modelVersion === oracleModelVersion) !== row.evidence) {
        throw new AtlasDataError('Исходный результат изменился. Пересмотрите рекомендацию.')
      }
      const forecast = forecastProgression(session, exercise, includeWarmup || row.modelVersion !== oracleModelVersion)
      const { recommendation, evidence } = forecast
      if ((decision.expected && decision.expected !== oracleDecisionToken(forecast)) ||
        (automatic === 'assistant' ? !canApplyAssistantGoal(forecast) : automatic && !forecast.canAutoApply) ||
        (recommendation.proposed.warmupGoals && !sameWarmup(item.prescription, exercise.base))) {
        throw new AtlasDataError('Рекомендация изменилась. Проверьте обновлённую цель перед подтверждением.')
      }
      const acceptedEvidence = { recommendation, evidence: evidence.signature, modelVersion: evidence.modelVersion }
      if (!decision.override && recommendation.kind === 'hold') {
        await this.db.progressionRecords.update(row.id, { ...acceptedEvidence, status: 'accepted', applied: recommendation.current })
        continue
      }
      if (decision.override && recommendation.kind === 'warning') {
        throw new AtlasDataError('Рекомендация заблокирована по результатам тренировки. Проверьте параметры позиции вручную.')
      }
      if (!decision.override && recommendation.kind !== 'increase' && recommendation.kind !== 'reps' && recommendation.kind !== 'manual') {
        throw new AtlasDataError('В этой рекомендации нет предложенного изменения.')
      }
      const policy = state?.policy ?? defaultPolicy
      const before = baseLoad(item.prescription, state?.reps)
      let applied: ReturnType<typeof applyLoad>
      try {
        let load = recommendation.proposed
        if (decision.override) {
          const { workSets: _manualCount, warmupGoals: _manualWarmup, ...manual } = decision.override
          load = { ...manual, ...(load.workSets === undefined ? {} : { workSets: load.workSets }),
            ...(load.warmupGoals ? { warmupGoals: load.warmupGoals } : {}) }
        }
        applied = applySessionGoal(item.prescription, load, policy, exercise)
      } catch (cause) {
        throw new AtlasDataError(cause instanceof Error ? cause.message : 'Недопустимая нагрузка.', { cause })
      }
      const updated = { ...item, ...protectTargetFields(item, !!applied.reps || !!applied.plan.workGoals || applied.plan.workSets !== item.prescription.workSets), prescription: applied.plan }
      await this.db.templates.put({ ...template, items: template.items.map((entry) => entry.id === item.id ? updated : entry) })
      const generation = await this.setState(template.id, updated, policy, applied.reps)
      const acceptedLoad = {
        ...baseLoad(applied.plan, applied.reps),
        ...(applied.plan.workSets !== item.prescription.workSets ? { workSets: applied.plan.workSets } : {}),
        ...(applied.plan.warmupGoals ? { warmupGoals: applied.plan.warmupGoals } : {}),
      }
      await this.db.progressionRecords.update(row.id, { ...acceptedEvidence, status: 'accepted', applied: acceptedLoad, ...(automatic ? { auto: generation } : {}) })
      await this.markPosition(template.id, item.id)
      await this.addHistory(template, item, before, acceptedLoad,
        decision.override ? 'Рекомендация изменена вручную перед подтверждением.' : recommendation.reason,
        decision.override ? 'manual' : 'recommendation', session.id)
    }
  }

  async undoAutomatic(id: string) {
    const row = await this.db.progressionRecords.get(id)
    if (!row?.auto || row.status !== 'accepted') throw new AtlasDataError('Автоматическое изменение уже отменено или недоступно.')
    const { template, item, state } = await this.position(row.templateId, row.positionId)
    if (!template || !item || !state || state.generation !== row.auto || state.basis !== progressionBasis(item.prescription)) {
      throw new AtlasDataError('Параметры уже изменились. Исправьте текущую цель в настройках позиции.')
    }
    const before = baseLoad(item.prescription, state.reps)
    const { plan, reps } = applyLoad(item.prescription, row.recommendation.current, state.policy)
    const updated = { ...item, prescription: plan }
    await this.db.templates.put({ ...template, items: template.items.map((entry) => entry.id === item.id ? updated : entry) })
    await this.setState(template.id, updated, state.policy, reps)
    await this.db.progressionRecords.update(row.id, { status: 'rejected' })
    await this.markPosition(template.id, item.id)
    await this.addHistory(template, item, before, baseLoad(plan, reps), 'Автоматическое изменение цели отменено.', 'manual', row.sourceId)
  }

  async review(id: string) {
    const row = await this.db.progressionRecords.get(id)
    if (!row || row.status !== 'review' || row.sourceDeleted) throw new AtlasDataError('Рекомендация недоступна для пересчёта.')
    const { item, state } = await this.position(row.templateId, row.positionId)
    const session = await this.db.sessions.get(row.recommendation.sourceSessionId)
    const exercise = session?.exercises.find((entry) => entry.id === row.sourceExerciseId)
    if (!this.matches(row, item, state) || !session || !exercise) throw new AtlasDataError('Параметры позиции изменились. Для оценки нужна новая тренировка.')
    const updated = this.makeRecord(session, exercise)
    if (updated) await this.db.progressionRecords.put(updated)
  }

  async forPosition(templateId: string, positionId: string) {
    const { item, state } = await this.position(templateId, positionId)
    const history = await this.history(templateId, positionId)
    return { item, state, history }
  }

  async history(templateId?: string, positionId?: string) {
    const entries = templateId !== undefined && positionId !== undefined
      ? await this.db.progressionHistory.where('[templateId+positionId]').equals([templateId, positionId]).toArray()
      : await this.db.progressionHistory.toArray()
    const sources = [...new Set(entries.flatMap((row) => row.sessionId ? [row.sessionId] : []))]
    const sessions = await this.db.sessions.bulkGet(sources)
    const byId = new Map(sessions.flatMap((session) => session ? [[session.id, session] as const] : []))
    const records = await this.db.progressionRecords.where('sourceId').anyOf(sources).toArray()
    const reviews = new Set(records.filter((row) => row.status === 'accepted' && row.needsReview)
      .map((row) => JSON.stringify([row.sourceId, row.templateId, row.positionId])))
    return entries.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)).map((row) => {
      const session = row.sessionId ? byId.get(row.sessionId) : undefined
      const memory = row.memory
      const exercise = memory && session?.exercises.find(item => item.id === memory.sourceExerciseId)
      const original = memory && records.find(item => 'goal:' + item.id === memory.candidate)
      const localTransfer = row.source === 'recommendation' && memory?.candidate === 'transfer:' + oracleModelVersion
      const transferredGoal = memory && entries.find(item => 'goal:' + item.id === memory.candidate &&
        item.source === 'recommendation' && item.memory?.candidate === 'transfer:' + oracleModelVersion)
      const stale = memory && (!session || !exercise || memoryEvidence(session, exercise) !== memory.evidence ||
        (!localTransfer && !transferredGoal && !memory.candidate.startsWith('fact:') &&
          (!original || original.status !== 'accepted' || original.needsReview || original.sourceDeleted)))
      return { ...row, sourceDate: session?.startedAt,
        needsReview: !!stale || (!!row.sessionId && reviews.has(JSON.stringify([row.sessionId, row.templateId, row.positionId]))) }
    })
  }

  async updatePosition(
    templateId: string, positionId: string, expectedBasis: string, expectedGeneration: string | undefined,
    policy: ProgressionPolicy, load?: ProgressionLoad, reset = false,
  ) {
    const { template, item, state } = await this.position(templateId, positionId)
    if (!template || !item || progressionBasis(item.prescription) !== expectedBasis || state?.generation !== expectedGeneration) {
      throw new AtlasDataError('Позиция изменилась. Откройте настройки заново.')
    }
    const before = baseLoad(item.prescription, state?.reps)
    const nextPolicy = reset ? defaultPolicy : parsePolicy(policy)
    const plan = item.prescription
    const after = reset ? plan.kind !== 'timed' && plan.workGoals
      ? loadFromWorkGoals(plan, plan.workGoals.map(row => row.seconds === undefined ? { ...row, reps: plan.minReps } : row))
      : baseLoad(plan) : load ?? before
    let applied: ReturnType<typeof applyLoad>
    try {
      applied = applyLoad(item.prescription, after, nextPolicy)
    } catch (cause) {
      throw new AtlasDataError(cause instanceof Error ? cause.message : 'Недопустимая нагрузка.', { cause })
    }
    const updated = { ...item, ...protectTargetFields(item, !!applied.reps || !!applied.plan.workGoals || applied.plan.workSets !== item.prescription.workSets), prescription: applied.plan }
    await this.db.templates.put({ ...template, items: template.items.map((entry) => entry.id === positionId ? updated : entry) })
    await this.setState(templateId, updated, nextPolicy, reset ? undefined : applied.reps)
    await this.markPosition(templateId, positionId)
    await this.addHistory(template, item, before, baseLoad(applied.plan, reset ? undefined : applied.reps),
      reset ? 'Сброшены цели повторений и настройки оценки.' : 'Изменение настроек позиции вручную.', reset ? 'reset' : 'manual')
  }

  deleteHistory(id: string) { return this.db.progressionHistory.delete(id) }
}
