import { deepStrictEqual, equal, ok } from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { AtlasDatabase } from '../../src/data/database'
import { AtlasRepository } from '../../src/data/repository'
import { createBackup } from '../../src/data/backup'
import { exerciseHistory, trainingStatistics } from '../../src/domain/analytics'
import { performedExercises } from '../../src/domain/exercisePassport'
import { readExerciseMemory } from '../../src/domain/memory'
import { exercisePerformance, forecastProgression } from '../../src/domain/guidedProgression'
import { addSessionSet, removePendingSet, withWorkingWeight } from '../../src/domain/sessionChanges'
import { confirmActual, parseWorkoutSession } from '../../src/domain/sessionValidation'
import { createSession, finishSession, pauseSession, resumeSession, sessionDuration, updateExercise, updateSet } from '../../src/domain/sessions'
import type { SetActual, SetDraft, WorkoutSession } from '../../src/domain/sessions'
import type { Prescription } from '../../src/domain/workouts'
import { press, plank, template } from '../session-fixtures'
import type { TrainingCycle } from '../../src/domain/training'
import { plan, profile as athlete } from '../training-fixtures'

const scenarios = [
  'новичок', 'пять лет', 'рост', 'снижение', 'скачки', 'смена программ', 'прерывание циклов',
  'вне расписания', 'без RIR и техники', 'частые исправления', 'ручная', 'автоматическая',
  'смена ролей', 'время', 'свой вес', 'отягощение', 'противовес', 'перезапуск без сети',
  'восстановление копии', 'комбинированный',
]
const roles = ['main', 'accessory', 'isolation'] as const
const dayMs = 86_400_000
const firstDay = Date.UTC(2020, 0, 2, 12)
const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10)
const drafts = { weight: '', reps: '', seconds: '', rir: '', technique: '' as const, pain: false, notes: '' }
const seedBase = 0x16009000

function random(seed: number) {
  let state = seed
  return (exclusive: number) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) % exclusive
  }
}

function prescription(profile: number, index: number, count: number): Prescription {
  const weight = profile === 2 ? count + 1 : profile === 3 ? 115 - count : profile === 4 ? (count % 2 ? 80 : 7) : 20.25
  const reps = { minReps: 8, maxReps: 12, secondsPerRep: 3, rir: 2, workSets: 6, warmupSets: 0, restSeconds: 30 }
  const weighted = { ...reps, unit: 'kg' as const, weightBasis: 'total' as const, baseWeight: weight, weightStep: .125,
    progression: profile === 10 ? 'manual' as const : count % 2 ? 'double' as const : 'linear' as const }
  if (index === 0) return { ...weighted, kind: 'external' }
  if (index === 1) return { ...weighted, kind: 'weighted' }
  if (index === 2) return { ...weighted, kind: 'assisted' }
  if (index === 3) return { ...reps, kind: 'bodyweight', progression: 'double' }
  return { ...plank.prescription, kind: 'timed', durationSeconds: 60, durationStep: 5, restSeconds: 30, workSets: 6, warmupSets: 0, progression: 'timed' }
}

type Row = { id: string; status: 'pending' | 'done' | 'skipped'; targetWeight?: number | undefined; actual?: SetActual }

function compareRows(session: WorkoutSession, rows: Row[], origin: string, initialPlan: number, time: number, elapsed: number, secondaryWork: number) {
  const exercise = session.exercises[0]!
  equal(JSON.stringify(exercise.origin), origin, 'исходная цель изменилась')
  deepStrictEqual(exercise.sets.map(set => ({
    id: set.id, status: set.status, targetWeight: set.target.weight,
    actual: set.actual && [set.actual.weight, set.actual.reps, set.actual.seconds, set.actual.rir, set.actual.technique, set.actual.pain],
  })), rows.map(row => ({
    id: row.id, status: row.status, targetWeight: row.targetWeight,
    actual: row.actual && [row.actual.weight, row.actual.reps, row.actual.seconds, row.actual.rir, row.actual.technique, row.actual.pain],
  })))
  equal(new Set(exercise.sets.map(set => set.id)).size, rows.length)
  const fact = rows.reduce((sum, row) => sum + (row.actual?.reps ?? row.actual?.seconds ?? 0), 0)
  const performed = rows.filter(row => row.status === 'done').length
  const result = exercisePerformance(exercise)
  equal(result.plan, initialPlan)
  equal(result.total, fact)
  equal(result.recorded, performed)
  equal(sessionDuration(session, time), elapsed)
  equal(session.exercises[1]!.sets.filter(set => set.status === 'done').length, secondaryWork)
}

function facts(session: WorkoutSession) {
  return [session.id, session.date, session.endedAt, session.exercises.map(exercise =>
    [exercise.id, exercise.role, exercise.origin, exercise.sets.filter(set => set.actual).map(set =>
      [set.id, set.actual!.reps, set.actual!.seconds, set.actual!.weight, set.actual!.rir, set.actual!.technique, set.actual!.pain])])]
}

const elapsedMs = (run: () => void) => {
  const start = performance.now()
  run()
  return performance.now() - start
}

describe('09 · независимая модель истории и последовательностей', () => {
  it.each(scenarios.map((name, profile) => ({ name, profile })))('$name', async ({ profile, name }) => {
    const seed = Number(process.env.ATLAS_CHAOS_SEED ?? seedBase + profile)
    const next = random(seed)
    let id = 0
    const makeId = () => `c09-${profile}-${++id}`
    const sessions: WorkoutSession[] = []
    const terminal = { steps: 0, operations: 0, confirmed: 0, checks: 0, work: 0, reps: 0, duration: 0 }
    const label = `chaos-09-${profile}`
    const db = new AtlasDatabase(label)
    const recovered = new AtlasDatabase(label + '-recovered')
    const repository = new AtlasRepository(db)
    const recovery = new AtlasRepository(recovered)
    const types = new Set()
    const library = [press, plank]
    const programs = new Map<string, typeof template>()
    const factors = { heavy: { weightFactor: 1.125, setFactor: 1, rir: 2 }, medium: { weightFactor: 1, setFactor: 1, rir: 3 }, light: { weightFactor: .9, setFactor: 1, rir: 4 } }
    const sequence = ['heavy', 'medium', 'light'] as const
    const cycles: TrainingCycle[] = Array.from({ length: 10 }, (_, index) => ({ ...plan, id: `chaos-cycle-${index}`, name: `Цикл ${index + 1}`,
      start: dateOf(firstDay + index * 36 * dayMs), end: dateOf(firstDay + (index * 36 + (profile === 6 ? 26 : 35)) * dayMs),
      weekMode: 'start' as const, sequence: [...sequence], factors, overrides: {} }))
    const cycleIds = new Set()
    const operations: unknown[] = []
    let session: WorkoutSession | undefined
    try {
      for (let count = 0; count < 105; count++) {
        operations.length = 0
        const timestamp = firstDay + count * (profile === 1 ? 18 : 3.4) * dayMs
        const start = Math.round(timestamp)
        const kind = profile >= 13 && profile <= 16 ? [4, 3, 1, 2][profile - 13]! : (profile + count) % 5
        const base = prescription(profile, kind, count)
        const work = { ...template, id: `chaos-program-${profile}-${profile === 5 ? Math.floor(count / 2) : count % 3}`,
          items: [{ id: 'target', exerciseId: press.id, prescription: base,
            role: roles[(profile === 12 ? count : profile) % roles.length]! },
          { id: 'control', exerciseId: plank.id, prescription: { ...plank.prescription, workSets: 6 } }] }
        programs.set(work.id, work)
        session = createSession(work, library, profile === 7 ? [] : cycles, start, makeId, [], true, dateOf(start))
        // The last ten cycles are contiguous. Profile 06 leaves gaps and the
        // five-year profile deliberately continues beyond the cycle dates.
        const day = Math.round((Date.parse(dateOf(start)) - Date.parse(dateOf(firstDay))) / dayMs)
        const cycleNumber = Math.floor(day / 36)
        const inCycle = profile !== 7 && cycleNumber < 10 && day % 36 <= (profile === 6 ? 26 : 35)
        equal(session.week?.cycleId, inCycle ? `chaos-cycle-${cycleNumber}` : undefined)
        const expectedWeek = inCycle ? sequence[Math.floor(day % 36 / 7) % sequence.length]! : undefined
        equal(session.week?.type, expectedWeek)
        if (session.week) cycleIds.add(session.week.cycleId)
        const exercise = session.exercises[0]!
        const control = session.exercises[1]!
        const origin = JSON.stringify(exercise.origin)
        const initialPlan = 6 * (base.kind === 'timed' ? base.durationSeconds : base.minReps)
        equal(exercise.sets.length, 6)
        const factor = expectedWeek ? factors[expectedWeek].weightFactor : 1
        types.add(base.kind)
        const controlSeconds = 12 + next(121)
        for (const set of control.sets) {
          const actual = confirmActual(control.adjusted, { ...drafts, seconds: String(controlSeconds) })
          session = updateSet(session, control.id, set.id, row => ({ ...row, status: 'done', actual, endedAt: start }))
        }
        let weight = 'baseWeight' in base
          ? Math.round((base.kind === 'assisted' ? base.baseWeight / factor : base.baseWeight * factor) * 1000) / 1000
          : undefined
        const rows: Row[] = exercise.sets.map(set => ({
          id: set.id, status: 'pending', ...(weight === undefined ? {} : { targetWeight: weight }),
        }))
        let paused = false
        let now = start
        let elapsed = 0
        for (let step = 0; step < 80; step++) {
          const operation = next(10)
          const gap = 500 + next(12_000)
          now += gap
          if (!paused) elapsed += gap
          const row = rows.length ? rows[next(rows.length)] : undefined
          const description: Record<string, unknown> = { step, operation, now, row: row?.id }
          operations.push(description)
          let invoked = true
          if (operation === 0 && rows.length < 20) {
            const id = makeId()
            description.added = id
            session = addSessionSet(session, exercise.id, 'work', id)
            rows.push({ id, status: 'pending', ...(weight === undefined ? {} : { targetWeight: weight }) })
          } else if (operation === 1 && row?.status === 'pending') {
            session = removePendingSet(session, exercise.id, row.id, false, now)
            rows.splice(rows.indexOf(row), 1)
          } else if (operation === 2 && row?.status === 'pending') {
            session = removePendingSet(session, exercise.id, row.id, true, now)
            row.status = 'skipped'
          } else if (operation === 3 && weight !== undefined) {
            const changed = next(1800) / 8
            description.weight = changed
            session = updateExercise(session, exercise.id, row => withWorkingWeight(row, changed))
            weight = changed
            for (const pending of rows) if (pending.status === 'pending') pending.targetWeight = changed
          } else if ((operation === 4 || operation === 5 || operation === 8) && row && row.status !== 'skipped' && (operation !== 5 || row.status === 'done')) {
            const amount = 1 + next(50)
            const actualWeight = weight === undefined ? undefined : operation === 8 ? next(2000) / 8 : row.targetWeight
            const evidence = profile === 8 || next(4) === 0 ? {} : { rir: next(6), technique: next(6) === 0 ? 'poor' as const : 'good' as const }
            const pain = next(20) === 0
            description.fact = { amount, actualWeight, evidence, pain }
            const supplied: SetDraft = { ...drafts, pain, ...(kind === 4 ? { seconds: String(amount) } : {
              reps: String(amount), rir: evidence.rir === undefined ? '' : String(evidence.rir),
              technique: evidence.technique ?? '', weight: actualWeight === undefined ? '' : String(actualWeight),
            }) }
            const actual = confirmActual(base, supplied)
            session = updateSet(session, exercise.id, row.id, set => ({ ...set, actual, status: 'done', endedAt: now }))
            row.status = 'done'
            row.actual = { pain, notes: '', ...(kind === 4 ? { seconds: amount } :
              { reps: amount, ...evidence, ...(actualWeight === undefined ? {} : { weight: actualWeight }) }) }
          } else if (operation === 6) {
            session = paused ? resumeSession(session, now) : pauseSession(session, now)
            paused = !paused
          } else if (operation === 7 || profile === 17) {
            session = parseWorkoutSession(JSON.parse(JSON.stringify(session)))
          } else if (operation === 9) {
            const recommendation = forecastProgression(session, session.exercises[0]!)
            ok(recommendation.performance.percent === null || Number.isFinite(recommendation.performance.percent))
            if (row?.actual?.pain && rows.every(r => !r.actual || r.actual.pain)) equal(recommendation.canAutoApply, false)
          } else invoked = false
          compareRows(session, rows, origin, initialPlan, now, elapsed, 6)
          terminal.steps++
          if (invoked) terminal.operations++
          terminal.checks += 8
        }
        session = finishSession(session, now, count % 2 === 0)
        equal(sessionDuration(session, now), elapsed)
        ok(session.exercises.every(exercise => exercise.sets.every(set => set.status !== 'pending')))
        const confirmed = rows.filter(row => row.status === 'done').length
        terminal.confirmed += confirmed + 6
        terminal.work += confirmed + 6
        terminal.reps += rows.reduce((sum, row) => sum + (row.actual?.reps ?? 0), 0)
        terminal.duration += elapsed / 1000
        sessions.push(session)
      }
      equal(new Set(sessions.map(session => session.id)).size, 105)
      const analyticsMs = elapsedMs(() => {
        const actual = trainingStatistics(sessions, [], '2020-01-01', '2027-01-01')
        deepStrictEqual([actual.done, actual.work, actual.reps], [105, terminal.work, terminal.reps])
        ok(Math.abs(actual.seconds - terminal.duration) < 1e-8)
      })
      const passportMs = elapsedMs(() => {
        const rows = performedExercises(sessions, library, [])
        equal(rows.find(({ id }) => id === plank.id)?.rows.length, 105)
        equal(exerciseHistory(sessions, plank.id).length, 105)
      })
      const newest = sessions.at(-1)!
      const oracleMs = elapsedMs(() => forecastProgression(newest, newest.exercises[0]!))
      const memoryMs = elapsedMs(() => {
        const view = readExerciseMemory({ key: 'chaos-audit', exerciseId: plank.id, prescription: plank.prescription },
          { sessions, library, templates: [...programs.values()], states: [], records: [], journal: [] }, dateOf(newest.startedAt), 'UTC')
        equal(view.history.length, 105)
      })
      const backup = createBackup({ settings: {}, profile: { ...athlete, name, age: athlete.age + profile }, exercises: library, templates: [...programs.values()], cycles, sessions })
      const importAt = performance.now()
      await repository.importBackup(backup)
      const importMs = performance.now() - importAt
      const exportAt = performance.now()
      const exported = await repository.exportBackup()
      const exportMs = performance.now() - exportAt
      await recovery.importBackup(JSON.parse(JSON.stringify(exported)))
      deepStrictEqual((await recovery.exportBackup()).data.sessions!.map(facts), exported.data.sessions!.map(facts))
      deepStrictEqual([...exported.data.sessions!].sort((a, b) => a.id.localeCompare(b.id)).map(facts),
        [...sessions].sort((a, b) => a.id.localeCompare(b.id)).map(facts))
      const earliest = sessions[0]!.startedAt
      const latest = sessions.at(-1)!.startedAt
      if (profile === 1) expect(latest - earliest).toBeGreaterThan(5 * 365 * dayMs)
      if (profile === 7) expect(cycleIds.size).toBe(0)
      if (profile === 19) expect(cycleIds.size).toBe(10)
      console.log('CHAOS_PROFILE', JSON.stringify({ profile, name, seed, sessions: sessions.length, ...terminal, cycleCount: cycleIds.size,
        historyDays: (latest - earliest) / dayMs, types: [...types], analyticsMs, passportMs, oracleMs, memoryMs, importMs, exportMs, bytes: Buffer.byteLength(JSON.stringify(exported)) }))
    } catch (error) {
      const evidence = process.env.ATLAS_CHAOS_EVIDENCE ?? 'test-results/chaos'
      mkdirSync(evidence, { recursive: true })
      const path = join(evidence, `profile-${profile}-seed-${seed}.json`)
      writeFileSync(path, JSON.stringify({ profile, name, seed, sessionIndex: sessions.length, operations, session }, null, 2))
      throw new Error(`Профиль ${profile}, seed ${seed}, сессия ${sessions.length}. Доказательства ${path}`, { cause: error })
    } finally {
      await db.delete()
      await recovered.delete()
    }
  }, 90_000)
})

it('ORACLE · 360 последовательных предложений на десятичной сетке', () => {
  const prior = prescription(0, 0, 1)
  if (prior.kind !== 'external') throw new Error('Требуется исходное предписание с весом')
  let baseWeight = 20.1
  let counter = 0
  for (let step = 0; step < 360; step++) {
    const prescription = { ...prior, baseWeight, weightStep: .1, workSets: 3, warmupSets: 0 }
    const program = { ...template, items: [{ id: 'precise', exerciseId: press.id, prescription }] }
    const at = firstDay + step * dayMs
    const session = createSession(program, [press], [], at, () => 'precision-' + ++counter)
    const exercise = session.exercises[0]!
    exercise.origin!.policy = { ...exercise.origin!.policy, autoWeight: true }
    for (const set of exercise.sets) {
      set.status = 'done'
      set.endedAt = at + 1000
      set.actual = { reps: 12, weight: baseWeight, pain: false, notes: '',
        ...(step % 3 === 0 ? {} : { rir: 3, ...(step % 3 === 1 ? {} : { technique: 'good' as const }) }) }
    }
    const finished = finishSession(session, at + 2000)
    const result = forecastProgression(finished, finished.exercises[0]!)
    const expected = (202 + step) / 10
    equal(result.recommendation.proposed.weight, expected, 'ступень ' + step)
    if (step % 3 !== 2) equal(result.canAutoApply, false)
    deepStrictEqual(result.recommendation.proposed.reps, [8, 8, 8])
    baseWeight = result.recommendation.proposed.weight!
  }
})
