import { goalKey, goalPlan, parseNextGoal, sourceKey } from '../domain/nextGoals'
import type { GoalChoice } from '../domain/nextGoals'
import { protectTargetFields } from '../domain/programPresets'
import { MemoryStore } from './memoryStore'
import type { MemoryChoice, MemoryRequest } from '../domain/memory'
import { layoutSections, parseCardLayout, parseCardLayouts } from '../domain/cardLayouts'
import type { CardLayout, CardLayouts, LayoutDevice, LayoutSection } from '../domain/cardLayouts'
import { nutritionEvidence } from '../domain/nutritionEvidence'
import { forecastProgression, plannedExerciseGoal } from '../domain/guidedProgression'
import { withWorkingWeight } from '../domain/sessionChanges'
import { applyLoad, applySessionGoal, defaultPolicy, loadFromWorkGoals, progressionBasis, progressionKey } from '../domain/progression'
import { intakeKeys, parseCalories, parsePeriod, parseWater, parseWellness, publicWellness, wellnessDefaults } from '../domain/wellness'
import type { CaloriesEntry, PeriodEntry, WaterEntry, WellnessSettings } from '../domain/wellness'
import { buildStarterPlan, parseOnboarding, requiresManual, starterTemplates } from '../domain/starterPrograms'
import type { Onboarding, ProgramId, StartAnswers } from '../domain/starterPrograms'
import { parseActivityReference } from '../domain/exerciseMetadata'
import type { ActivityReference } from '../domain/exerciseMetadata'
import { catalogById } from '../domain/exerciseCatalog'
import { defaultLibraryPreferences, parseLibraryPreferences, parseScenario } from '../domain/libraryPreferences'
import type { HomePanel, LibraryPreferences, PeriodScenario } from '../domain/libraryPreferences'
import { activeCycle, defaultMetrics, parseMeasurement, parseMeasurementMetric } from '../domain/measurements'
import type { Measurement, MeasurementMetric } from '../domain/measurements'
import { currentAdjustment, parseAdjustment } from '../domain/adaptation'
import { calculateNutrition, defaultNutrition, parseNutritionSettings } from '../domain/nutrition'
import type { NutritionSettings } from '../domain/nutrition'
import type { ProgressionLoad, ProgressionPolicy, ProgressionState } from '../domain/progression'
import { ProgressionStore } from './progressionStore'
import type { ProgressionDecision } from './progressionStore'
import { dayNumber, dayString, isDate, todayDate } from '../domain/dates'
import { canRun, generateSchedule, includePendingPositions, nextPlanned, parsePlanned, parseSchedule, plannedCatalogExercise, plannedComposition, plannedExtraKey, plannedStages, suggestedWorkout, plannedPositionKey } from '../domain/schedule'
import type { CycleSchedule, PlannedInput, PlannedWorkout } from '../domain/schedule'
import { presentPhases } from '../domain/workoutStages'
import { adjustPrescription, createSession, newSet, weekAtDate, workoutDate } from '../domain/sessions'
import type { WorkoutSession } from '../domain/sessions'
import { parseWorkoutSession } from '../domain/sessionValidation'
import { parseExerciseDraft, parsePrescription, parseWorkoutDraft, withWorkSetCount } from '../domain/workouts'
import type { Exercise, ExerciseDraft, PendingWeight, Prescription, WorkoutDraft, WorkoutItem, WorkoutTemplate } from '../domain/workouts'
import { cycleWeeks, parseCycle, parsePlan, parseProfile } from '../domain/training'
import { alignFutureWeeks } from '../domain/training'
import type { AthleteProfile, CyclePlan, TrainingCycle, WeekType } from '../domain/training'
import { liveQuery } from 'dexie'
import { createBackup, validateBackup, withoutPeriods } from './backup'
import type { AtlasBackup } from './backup'
import { AtlasDatabase } from './database'
import { AtlasDataError, isTheme } from './model'
import type { AtlasData, Theme } from './model'

export const legacyThemeKey = 'atlas.theme'
const recoveryKey = 'before-import'

export function newRecordId() {
  // getRandomValues also works when Vite is opened over local HTTP on a phone.
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

class WorkoutRepositoryError extends AtlasDataError {}

type PlannedProgressionGoal = ReturnType<typeof plannedExerciseGoal> & {
  date: string; projected: boolean; manual: boolean; week: WeekType | undefined
}
type LegacyStorage = Pick<Storage, 'getItem' | 'removeItem'>

export class AtlasRepository {
  private readonly progression: ProgressionStore
  private readonly memory: MemoryStore
  private initialization: Promise<void> | undefined

  constructor(
    private readonly db: AtlasDatabase,
    private readonly legacyStorage?: () => LegacyStorage,
  ) {
    this.progression = new ProgressionStore(db, newRecordId)
    this.memory = new MemoryStore(db, newRecordId)
  }

  private async migrateLegacyTheme() {
    let storage: LegacyStorage | undefined
    let theme: string | null | undefined
    try {
      storage = this.legacyStorage?.()
      theme = storage?.getItem(legacyThemeKey)
    } catch {
      // On some origins Web Storage is unavailable even when IndexedDB works.
      return
    }
    if (!storage || theme == null) return

    const legacy = storage
    await this.db.transaction('rw', this.db.settings, async () => {
      // Re-read after acquiring the lock. Another tab may have migrated or reset it.
      const value = legacy.getItem(legacyThemeKey)
      if (isTheme(value) && !await this.db.settings.get('theme')) {
        await this.db.settings.add({ key: 'theme', value })
      }
    })
    legacy.removeItem(legacyThemeKey)
  }

  private initialize() {
    this.initialization ??= this.migrateLegacyTheme().catch((error: unknown) => {
      this.initialization = undefined
      throw error
    })
    return this.initialization
  }

  private async run<T>(message: string, operation: () => Promise<T>): Promise<T> {
    try {
      await this.initialize()
      return await operation()
    } catch (cause) {
      if (cause instanceof AtlasDataError) throw cause
      throw new AtlasDataError(message, { cause })
    }
  }

  private async readTheme(): Promise<AtlasData['settings']> {
    const entry = await this.db.settings.get('theme')
    if (!entry) return {}
    if (!isTheme(entry.value)) throw new AtlasDataError('В базе повреждена настройка темы.')
    return { theme: entry.value }
  }

  getSettings(): Promise<AtlasData['settings']> {
    return this.run('Не удалось прочитать настройки.', async () => ({ ...await this.readTheme(), ...await this.readCardSettings() }))
  }

  watchTheme(onTheme: (theme: Theme) => void, onError: (error: AtlasDataError) => void) {
    let cancelled = false
    let unsubscribe: (() => void) | undefined
    const reportError = (cause: unknown) => {
      if (!cancelled) onError(new AtlasDataError('Не удалось загрузить настройки из локальной базы.', { cause }))
    }
    void this.initialize().then(() => {
      if (cancelled) return
      const subscription = liveQuery(async (): Promise<{ theme: Theme } | { error: unknown }> => {
        try {
          return { theme: (await this.readTheme()).theme ?? 'system' }
        } catch (error) {
          // Dexie suppresses DatabaseClosedError from the live query error channel.
          return { error }
        }
      }).subscribe({
        next: (result) => {
          if ('error' in result) reportError(result.error)
          else onTheme(result.theme)
        },
        error: reportError,
      })
      unsubscribe = () => subscription.unsubscribe()
    }).catch(reportError)
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }

  private async readCardSettings(): Promise<{ cardLayouts?: CardLayouts }> {
    const entry = await this.db.settings.get('card-layouts')
    return entry ? { cardLayouts: parseCardLayouts(entry.value) } : {}
  }

  watchCardLayouts(onData: (layouts: CardLayouts) => void, onError: (error: unknown) => void) {
    let active = true
    let unsubscribe: (() => void) | undefined
    void this.initialize().then(() => {
      if (!active) return
      const subscription = liveQuery(async () => (await this.readCardSettings()).cardLayouts ?? {})
        .subscribe({ next: onData, error: onError })
      unsubscribe = () => subscription.unsubscribe()
    }).catch(error => { if (active) onError(error) })
    return () => { active = false; unsubscribe?.() }
  }

  saveCardLayout(section: LayoutSection, device: LayoutDevice, update: CardLayout | ((current: CardLayout) => CardLayout)) {
    return this.run('Не удалось сохранить композицию.', () => this.db.transaction('rw', this.db.settings, async () => {
      if (!Object.hasOwn(layoutSections, section) || (device !== 'mobile' && device !== 'desktop')) throw new Error('Неизвестная композиция.')
      const { cardLayouts = {} } = await this.readCardSettings()
      const devices = { ...cardLayouts[section] }
      const items = typeof update === 'function' ? update(devices[device] ?? []) : update
      if (items.length) devices[device] = parseCardLayout(items)
      else delete devices[device]
      if (Object.keys(devices).length) cardLayouts[section] = devices
      else delete cardLayouts[section]
      if (Object.keys(cardLayouts).length) await this.db.settings.put({ key: 'card-layouts', value: cardLayouts })
      else await this.db.settings.delete('card-layouts')
      return cardLayouts
    }))
  }

  saveTheme(value: Theme): Promise<void> {
    return this.run('Не удалось сохранить тему.', async () => {
      if (!isTheme(value)) throw new AtlasDataError('Неизвестная тема.')
      await this.db.settings.put({ key: 'theme', value })
    })
  }

  private get dataTables() {
    return [...this.wellnessTables, this.db.nextGoals, this.db.settings, this.db.libraryPreferences, this.db.measurements, this.db.measurementMetrics, this.db.nutritionAdjustments, this.db.nutrition, this.db.profiles, this.db.cycles, this.db.exercises, this.db.templates, this.db.sessions, this.db.planned, ...this.progression.tables]
  }

  private async readProfile(): Promise<AthleteProfile | undefined> {
    const entry = await this.db.profiles.get('athlete')
    return entry ? parseProfile(entry) : undefined
  }

  private get wellnessTables() {
    return [this.db.wellness, this.db.periods, this.db.waterLog, this.db.caloriesLog]
  }

  private async readWellness() {
    const [settings, periods, waterLog, caloriesLog] = await Promise.all([
      this.db.wellness.get('wellness'), this.db.periods.toArray(), this.db.waterLog.toArray(), this.db.caloriesLog.toArray(),
    ])
    return { settings: settings ? parseWellness(settings) : undefined, periods, waterLog, caloriesLog }
  }

  watchWellness(onData: (data: Awaited<ReturnType<AtlasRepository['getWellness']>>) => void, onError: (cause: unknown) => void) {
    const subscription = liveQuery(() => this.db.transaction('r', this.wellnessTables, () => this.readWellness()))
      .subscribe({ next: (data) => onData({ ...data, settings: data.settings ?? wellnessDefaults }), error: onError })
    return () => subscription.unsubscribe()
  }

  getWellness() {
    return this.run('Не удалось загрузить учёт.', () => this.db.transaction('r', this.wellnessTables, async () => {
      const data = await this.readWellness()
      return { ...data, settings: data.settings ?? wellnessDefaults }
    }))
  }

  saveWellness(changes: Partial<WellnessSettings>) {
    return this.run('Не удалось сохранить настройки.', () => this.db.transaction('rw', this.db.wellness, async () => {
      const saved = await this.db.wellness.get('wellness')
      await this.db.wellness.put({ ...parseWellness({ ...saved, ...changes }), key: 'wellness' })
    }))
  }

  noteHelp(section: string) {
    return this.run('Не удалось сохранить подсказку.', () => this.db.transaction('rw', this.db.wellness, async () => {
      const saved = parseWellness(await this.db.wellness.get('wellness') ?? {})
      await this.db.wellness.put({ ...saved, helpSeen: [...new Set([...saved.helpSeen, section])], key: 'wellness' })
    }))
  }

  savePeriod(input: Omit<PeriodEntry, 'id'> & { id?: string }) {
    const entry = parsePeriod({ ...input, id: input.id ?? newRecordId() })
    return this.run('Не удалось сохранить запись.', () => this.db.transaction('rw', this.db.periods, this.db.wellness, async () => {
      if (!(await this.db.wellness.get('wellness'))?.periods) throw new WorkoutRepositoryError('Сначала включи учёт цикла.')
      if (entry.start > todayDate() || (entry.end && entry.end > todayDate()) || (entry.checkedOn && entry.checkedOn > todayDate()))
        throw new WorkoutRepositoryError('Укажи фактические даты до сегодняшнего дня включительно.')
      await this.db.periods.put(entry)
    }))
  }

  deletePeriod(id: string) { return this.run('Не удалось удалить запись.', () => this.db.periods.delete(id)) }

  clearPeriods() {
    return this.run('Не удалось удалить данные цикла.', () => this.db.transaction('rw', this.db.periods, this.db.wellness, this.db.recovery, async () => {
      await this.db.periods.clear()
      const settings = await this.db.wellness.get('wellness')
      if (settings) await this.db.wellness.put({ ...publicWellness(settings), key: 'wellness' })
      const recovery = await this.db.recovery.get(recoveryKey)
      if (recovery) await this.db.recovery.put({ ...recovery, backup: withoutPeriods(recovery.backup) })
    }))
  }

  saveWater(input: Omit<WaterEntry, 'id'> & { id?: string }) {
    const entry = parseWater({ ...input, id: input.id ?? newRecordId() })
    return this.run('Не удалось сохранить воду.', async () => {
      if (entry.date > todayDate()) throw new WorkoutRepositoryError('Можно записать только уже выпитую воду.')
      return this.db.transaction('rw',this.db.waterLog,async () => {
        const old = input.id ? await this.db.waterLog.get(input.id) : undefined
        return this.db.waterLog.put({...entry,...(old ? old.createdAt === undefined ? {} : {createdAt:old.createdAt} : {createdAt:Date.now()})})
      })
    })
  }

  deleteWater(id: string) { return this.run('Не удалось удалить запись воды.', () => this.db.waterLog.delete(id)) }

  saveCalories(input: CaloriesEntry, operation: 'set' | 'add') {
    const row = parseCalories(input)
    return this.run('Не удалось сохранить калории.', () => this.db.transaction('rw', this.db.caloriesLog, async () => {
      if (row.date > todayDate()) throw new WorkoutRepositoryError('Будущий день пока нельзя записать.')
      const previous = await this.db.caloriesLog.get(row.date)
      const next = { ...previous, ...row }
      for (const key of intakeKeys) if (operation === 'add' && row[key] !== undefined) next[key] = row[key] + (previous?.[key] ?? 0)
      await this.db.caloriesLog.put(parseCalories(next))
    }))
  }

  replaceIntake(date: string, expected: CaloriesEntry | undefined, next?: CaloriesEntry) {
    return this.run('Не удалось изменить дневной итог.', () => this.db.transaction('rw', this.db.caloriesLog, async () => {
      const previous = await this.db.caloriesLog.get(date)
      if (previous?.complete !== expected?.complete || intakeKeys.some(k => previous?.[k] !== expected?.[k]))
        throw new Error('Запись изменилась. Проверь актуальные значения.')
      if (date > todayDate() || next && next.date !== date) throw new Error('Проверь дату записи.')
      if (next) await this.db.caloriesLog.put(parseCalories(next))
      else await this.db.caloriesLog.delete(date)
    }))
  }

  deleteCalories(date: string) { return this.run('Не удалось удалить запись калорий.', () => this.db.caloriesLog.delete(date)) }

  private async readData(): Promise<AtlasData> {
    const [settings, profile, cycles, exercises, templates, sessions, progressionStates, progressionRecords, progressionHistory, planned, nutrition, measurements, measurementMetrics, nutritionAdjustments, libraryPreferences, onboarding, wellness, nextGoals] = await Promise.all([
      this.getSettings(), this.readProfile(), this.db.cycles.toArray(), this.db.exercises.toArray(), this.db.templates.toArray(), this.db.sessions.toArray(),
      this.db.progressionStates.toArray(), this.db.progressionRecords.toArray(), this.db.progressionHistory.toArray(), this.db.planned.toArray(), this.db.nutrition.get('nutrition'), this.db.measurements.toArray(), this.db.measurementMetrics.toArray(), this.db.nutritionAdjustments.toArray(), this.db.libraryPreferences.get('library'), this.db.settings.get('onboarding'), this.readWellness(), this.db.nextGoals.toArray(),
    ])
    return {
      settings, ...(wellness.settings ? { wellness: wellness.settings } : {}),
      ...(wellness.periods.length ? { periods: wellness.periods } : {}),
      ...(wellness.waterLog.length ? { waterLog: wellness.waterLog } : {}),
      ...(wellness.caloriesLog.length ? { caloriesLog: wellness.caloriesLog } : {}),
      ...(onboarding?.key === 'onboarding' ? { onboarding: parseOnboarding(onboarding.value) } : {}), ...(libraryPreferences ? { libraryPreferences: parseLibraryPreferences(libraryPreferences) } : {}), ...(measurements.length ? { measurements } : {}), ...(measurementMetrics.length ? { measurementMetrics } : {}),
      ...(nutritionAdjustments.length ? { nutritionAdjustments } : {}), ...(nutrition ? { nutrition: parseNutritionSettings(nutrition.value) } : {}), ...(planned.length ? { planned } : {}), ...(profile ? { profile } : {}), ...(cycles.length ? { cycles } : {}),
      ...(exercises.length ? { exercises } : {}), ...(templates.length ? { templates } : {}), ...(sessions.length ? { sessions } : {}),
      ...(nextGoals.length ? { nextGoals } : {}),
      ...(progressionStates.length ? { progressionStates } : {}),
      ...(progressionRecords.length ? { progressionRecords } : {}),
      ...(progressionHistory.length ? { progressionHistory } : {}),
    }
  }

  private get nutritionTables() {
    return [this.db.wellness, this.db.caloriesLog, this.db.periods, this.db.nutrition, this.db.profiles, this.db.cycles, this.db.planned, this.db.sessions, this.db.measurements, this.db.nutritionAdjustments, this.db.libraryPreferences]
  }

  private readNutritionData() {
    return this.db.transaction('r', this.nutritionTables, async () => {
      // Start Dexie reads in the live-query scope, before awaiting legacy storage initialization.
      const [saved, profile, cycles, planned, sessions, measurements, adjustments, library, wellness, caloriesLog, periods] = await Promise.all([
        this.db.nutrition.get('nutrition'), this.readProfile(), this.db.cycles.toArray(),
        this.db.planned.toArray(), this.db.sessions.toArray(), this.db.measurements.toArray(), this.db.nutritionAdjustments.toArray(), this.db.libraryPreferences.get('library'),
        this.db.wellness.get('wellness'), this.db.caloriesLog.toArray(), this.db.periods.toArray(),
      ])
      const settings = saved ? parseNutritionSettings(saved.value) : defaultNutrition
      return { settings: { ...settings, showOnHome: library?.panels.find(({ id }) => id === 'nutrition')?.visible ?? settings.showOnHome }, profile, cycles, planned, sessions, measurements, adjustments, wellness, caloriesLog, periods }
    })
  }

  getNutritionData() {
    return this.run('Не удалось загрузить данные питания.', () => this.readNutritionData())
  }

  watchNutrition(onData: (data: Awaited<ReturnType<AtlasRepository['getNutritionData']>>) => void, onError: (error: unknown) => void) {
    const subscription = liveQuery(() => this.readNutritionData().then(
      (data) => ({ data }),
      (error: unknown) => ({ error }),
    )).subscribe({
      next: (result) => { if ('data' in result) onData(result.data); else onError(result.error) },
      error: onError,
    })
    return () => subscription.unsubscribe()
  }

  saveNutrition(input: NutritionSettings) {
    return this.run('Не удалось сохранить настройки питания.', () =>
      this.db.transaction('rw', this.db.nutrition, this.db.libraryPreferences, async () => {
        const value = parseNutritionSettings(input)
        const preferences = await this.db.libraryPreferences.get('library')
        await this.db.nutrition.put({ key: 'nutrition', value })
        if (preferences && preferences.panels.find(({ id }) => id === 'nutrition')?.visible !== value.showOnHome) {
          await this.db.libraryPreferences.put({ ...preferences,
            panels: preferences.panels.map((panel) => panel.id === 'nutrition' ? { ...panel, visible: value.showOnHome } : panel) })
        }
      }))
  }

  resetNutrition() {
    return this.run('Не удалось сбросить настройки питания.', () => this.db.nutrition.delete('nutrition'))
  }

  watchMeasurements(onData: (data: { measurements: Measurement[]; metrics: MeasurementMetric[]; cycles: TrainingCycle[]; profile?: AthleteProfile | undefined }) => void,
    onError: (error: unknown) => void) {
    const subscription = liveQuery(async () => {
      const [measurements, metrics, cycles, profile] = await Promise.all([
        this.db.measurements.toArray(), this.db.measurementMetrics.toArray(), this.db.cycles.toArray(), this.readProfile(),
      ])
      const saved = new Map(metrics.map((metric) => [metric.id, metric]))
      return { measurements, metrics: [...defaultMetrics.map((metric) => saved.get(metric.id) ?? metric),
        ...metrics.filter((metric) => !defaultMetrics.some(({ id }) => metric.id === id))], cycles, profile }
    }).subscribe({ next: onData, error: onError })
    return () => subscription.unsubscribe()
  }

  saveMeasurements(inputs: Array<Pick<Measurement, 'metric' | 'date' | 'value' | 'notes'> & { id?: string }>) {
    return this.run('Не удалось сохранить замер.', () =>
      this.db.transaction('rw', [this.db.measurements, this.db.measurementMetrics], async () => {
        const rows = []
        for (const input of inputs) {
          const prior = input.id ? await this.db.measurements.get(input.id) : undefined
          if (input.id && (!prior || prior.metric !== input.metric)) throw new Error('Замер уже изменён или удалён.')
          if (input.metric !== 'weight' && !defaultMetrics.some(({ id }) => id === input.metric) && !await this.db.measurementMetrics.get(input.metric)) {
            throw new Error('Показатель уже удалён.')
          }
          if (input.date > todayDate()) throw new Error('Замер можно записать за сегодня или прошедший день.')
          rows.push(parseMeasurement({ ...input, id: input.id ?? newRecordId(), createdAt: prior?.createdAt ?? Date.now() }))
        }
        await this.db.measurements.bulkPut(rows)
        return rows
      }))
  }

  deleteMeasurement(id: string) {
    return this.run('Не удалось удалить замер.', () => this.db.measurements.delete(id))
  }

  saveMeasurementMetric(input: Omit<MeasurementMetric, 'id'> & { id?: string }) {
    return this.run('Не удалось сохранить показатель.', () =>
      this.db.transaction('rw', [this.db.measurements, this.db.measurementMetrics], async () => {
        const metric = parseMeasurementMetric({ ...input, id: input.id ?? newRecordId() })
        const current = await this.db.measurementMetrics.get(metric.id)
        if (current && current.unit !== metric.unit && await this.db.measurements.where('metric').equals(metric.id).count()) {
          throw new Error('Для другой единицы измерения создай отдельный показатель.')
        }
        await this.db.measurementMetrics.put(metric)
        return metric
      }))
  }

  deleteMeasurementMetric(id: string) {
    return this.run('Не удалось удалить показатель.', () =>
      this.db.transaction('rw', [this.db.measurements, this.db.measurementMetrics], async () => {
        if (defaultMetrics.some((metric) => metric.id === id)) throw new Error('Встроенный показатель можно скрыть.')
        if (await this.db.measurements.where('metric').equals(id).count()) throw new Error('У показателя есть замеры. Его можно скрыть.')
        await this.db.measurementMetrics.delete(id)
      }))
  }

  saveNutritionAdjustment(cycleId: string, action: 'apply' | 'decline' | 'reverse', step = 100) {
    return this.run('Не удалось сохранить решение по питанию.', () =>
      this.db.transaction('rw', this.nutritionTables, async () => {
        const data = await this.readNutritionData()
        const today = todayDate()
        const date = dayString(dayNumber(today) + 1)
        const cycle = activeCycle(data.cycles, today)
        const tomorrow = activeCycle(data.cycles, date)
        if (!cycle || cycle.id !== cycleId || tomorrow?.id !== cycle.id) throw new WorkoutRepositoryError('Цикл уже закончился или изменился.')
        const pending = data.adjustments.find((row) => row.cycleId === cycleId && row.cycleType === cycle.type && row.date === date)
        if (action === 'reverse' && pending) {
          await this.db.nutritionAdjustments.delete(pending.id)
          return
        }
        if (pending) throw new WorkoutRepositoryError('Решение на эту дату уже сохранено.')
        const report = nutritionEvidence({ ...data, today }, cycle, today)
        const input = { ...data, today }
        const before = calculateNutrition(input, date)
        if ('problem' in before || before.day.calories === undefined) throw new WorkoutRepositoryError('Исходная цель сейчас недоступна.')
        if (action !== 'reverse' && !report.direction) throw new WorkoutRepositoryError(report.message)
        if (action === 'apply' && (!Number.isInteger(step) || step < 50 || step > 150)) throw new WorkoutRepositoryError('Шаг должен быть от 50 до 150 ккал.')
        const current = currentAdjustment(data.adjustments, cycle, today)?.offset ?? 0
        if (action === 'reverse' && !current) throw new WorkoutRepositoryError('Активной корректировки нет.')
        const delta = action === 'apply' ? report.direction * step : action === 'reverse' ? -current : 0
        const after = before.day.average + delta
        const ceiling = Math.round(before.energy.maintenance * (cycle.type === 'bulk' ? 1.1 : 1))
        const floor = Math.round(before.energy.maintenance * (cycle.type === 'cut' ? 0.85 : 1))
        if (action === 'apply' && (after > ceiling || after < floor || Math.abs(current + delta) > 300 || before.day.goal.adjustment === 0)) {
          throw new WorkoutRepositoryError('Этот шаг выходит за границы цели цикла. Сохрани прежние значения или выбери меньший шаг.')
        }
        const row = parseAdjustment({ id: newRecordId(), cycleId, cycleType: cycle.type, date, before: before.day.average,
          after, offset: current + delta, reason: action === 'reverse' ? 'Пользователь вернул исходную цель.' : report.message,
          kind: action === 'apply' ? 'applied' : action === 'decline' ? 'declined' : 'reversed' })
        const validated = calculateNutrition({ ...input, adjustments: [...data.adjustments, row] }, date)
        if ('problem' in validated || validated.day.calories === undefined || (action === 'apply' && validated.budget === undefined)) {
          throw new WorkoutRepositoryError('С этим шагом не сходится безопасный расчёт калорий или БЖУ.')
        }
        await this.db.nutritionAdjustments.add(row)
      }))
  }

  getStarterContext() {
    return this.run('Не удалось загрузить настройку.', () => this.db.transaction('r', this.dataTables, async () => {
      const [state, profile, savedNutrition, cycles, ...counts] = await Promise.all([
        this.db.settings.get('onboarding'), this.readProfile(), this.db.nutrition.get('nutrition'), this.db.cycles.toArray(),
        ...this.dataTables.filter((table) => table !== this.db.settings && table !== this.db.wellness).map((table) => table.count()),
      ])
      const onboarding = state?.key === 'onboarding' ? parseOnboarding(state.value) : undefined
      const hadData = counts.some((count) => count > 0) || !!await this.db.settings.get('theme')
      return { onboarding, profile, cycles, nutrition: savedNutrition?.value ?? defaultNutrition, hadData }
    }))
  }

  saveOnboarding(input: Onboarding) {
    return this.run('Не удалось сохранить анкету.', () =>
      this.db.settings.put({ key: 'onboarding', value: parseOnboarding(input) }))
  }

  applyStarter(id: ProgramId, input: StartAnswers, copyOnly = false, allowOverlap = false, inheritance: MemoryChoice[] = []) {
    const answers = parseOnboarding({ step: 4, answers: input }).answers
    return this.run('Не удалось применить программу.', () => this.db.transaction('rw', this.dataTables, async () => {
      const profile = await this.readProfile()
      const stored = await this.db.settings.get('onboarding')
      const prior = stored?.key === 'onboarding' ? stored.value.answers : undefined
      if (requiresManual(answers) || (profile?.age !== undefined && profile.age < 18) ||
        (copyOnly && prior && requiresManual(prior))) throw new WorkoutRepositoryError('Для этих условий доступна ручная настройка.')
      const today = todayDate()
      const plan = copyOnly ? undefined : buildStarterPlan(id, answers, today,
        (await this.db.nutrition.get('nutrition'))?.value ?? defaultNutrition, profile)
      if (plan && !allowOverlap && !await this.db.cycles.get(plan.cycle.id) && (await this.db.cycles.toArray())
        .some((cycle) => cycle.end >= plan.cycle.start && cycle.start <= plan.cycle.end)) {
        throw new WorkoutRepositoryError('Подтверди создание отдельного цикла с пересекающимися датами.')
      }
      const templates = plan?.templates ?? starterTemplates(id, answers)
      const confirmed = await this.memory.verify(inheritance)
      if (confirmed.some(({ request }) => !templates.some(({ id }) => id === request.templateId))) {
        throw new WorkoutRepositoryError('Состав готовой программы изменился.')
      }
      for (const template of templates) {
        const choices = confirmed.filter(({ request }) => request.templateId === template.id)
        const existing = await this.db.templates.get(template.id)
        if (!existing) {
          const saved = await this.persistTemplate(template, undefined, undefined, template.id)
          await this.applyTemplateMemory(saved, choices)
        } else if (choices.length) {
          await this.checkTemplateMemoryRetry(existing, choices)
        }
      }
      let cycleId: string | undefined
      if (plan) {
        const saved = await this.db.cycles.get(plan.cycle.id)
        if (!saved) {
          await this.db.cycles.add(plan.cycle)
          await this.reconcileSchedule(plan.cycle, plan.cycle.schedule!, today)
        }
        cycleId = plan.cycle.id
        if (!profile && plan.profile) await this.db.profiles.add({ ...plan.profile, id: 'athlete' })
        await this.db.settings.put({ key: 'onboarding', value: { step: 4, answers, program: id, dismissed: true } })
      }
      return { templateIds: templates.map(({ id }) => id), cycleId }
    }))
  }

  setStarterWeights(templateId: string, values: Array<{ id: string; weight: number }>, removed: string[] = []) {
    return this.run('Не удалось сохранить стартовые веса.', () => this.db.transaction('rw',
      [this.db.templates, this.db.exercises, ...this.progression.tables], async () => {
        const current = await this.db.templates.get(templateId)
        if (!current?.pendingWeights?.length) throw new WorkoutRepositoryError('Начальные веса уже изменены.')
        const weights = new Map(values.map((row) => [row.id, row.weight]))
        const discard = new Set(removed)
        const items = [...current.items]
        const pending = [...current.pendingWeights].sort((a, b) => a.order - b.order)
        let dropped = 0
        for (const { order, prescription, ...position } of pending) {
          if (discard.has(position.id)) { dropped++; continue }
          const weight = weights.get(position.id)
          if (weight === undefined) throw new WorkoutRepositoryError('Заполните вес или уберите позицию.')
          items.splice(order - dropped, 0, { ...position, prescription: parsePrescription({ ...prescription, baseWeight: weight }) })
        }
        const { pendingWeights: _pending, ...base } = current
        return this.persistTemplate(parseWorkoutDraft({ ...base, items }), current)
      }))
  }

  getProfile() {
    return this.run('Не удалось загрузить профиль.', () => this.readProfile())
  }

  async saveProfile(input: AthleteProfile): Promise<void> {
    const profile = parseProfile(input)
    return this.run('Не удалось сохранить профиль.', async () => {
      await this.db.profiles.put({ ...profile, id: 'athlete' })
    })
  }

  resetProfile(): Promise<void> {
    return this.run('Не удалось сбросить профиль.', () => this.db.profiles.delete('athlete'))
  }

  getCycles() {
    return this.run('Не удалось загрузить тренировочные циклы.', async () => {
      const cycles = await this.db.cycles.toArray()
      return cycles.sort((a, b) => b.start.localeCompare(a.start) || a.name.localeCompare(b.name, 'ru'))
    })
  }

  async saveCycle(input: CyclePlan, id?: string): Promise<TrainingCycle> {
    const plan = parsePlan(input)
    return this.run('Не удалось сохранить цикл.', () =>
      this.db.transaction('rw', [this.db.cycles, this.db.planned, this.db.templates], async () => {
        const previous = id === undefined ? undefined : await this.db.cycles.get(id)
        if (id !== undefined && !previous) throw new Error('Цикл удалён в другой вкладке.')
        const overrides = previous?.overrides ?? {}
        // Keep dated overrides, including weeks outside the updated range.
        const schedule = plan.schedule ?? previous?.schedule
        const changed = previous && (previous.start !== plan.start || previous.end !== plan.end ||
          previous.startWeight !== plan.startWeight || previous.targetWeight !== plan.targetWeight)
        const baseline = previous?.baseline ?? (changed && previous?.startWeight !== undefined && previous.targetWeight !== undefined ? {
          start: previous.start, end: previous.end, startWeight: previous.startWeight, targetWeight: previous.targetWeight,
        } : undefined)
        const cycle = { ...plan, ...(previous?.alignedFrom ? { alignedFrom: previous.alignedFrom } : {}),
          weekMode: previous ? previous.weekMode ?? 'calendar' as const : plan.weekMode ?? 'start' as const, id: id ?? newRecordId(), overrides, ...(baseline ? { baseline } : {}), ...(schedule ? { schedule } : {}) }
        if (cycle.schedule) {
          const first = cycle.schedule.first < cycle.start ? cycle.start : cycle.schedule.first > cycle.end ? cycle.end : cycle.schedule.first
          cycle.schedule = { ...cycle.schedule, first }
          await this.reconcileSchedule(cycle, cycle.schedule)
        }
        await this.db.cycles.put(parseCycle(cycle))
        return cycle
      }),
    )
  }

  alignCycle(expected: TrainingCycle) {
    return this.run('Не удалось изменить границы недель.', () => this.db.transaction('rw',this.db.cycles,async () => {
      const current = await this.db.cycles.get(expected.id)
      if (!current || JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('Цикл изменился. Обнови предпросмотр.')
      await this.db.cycles.put(alignFutureWeeks(current,todayDate()))
    }))
  }

  setWeekType(id: string, date: string, type: WeekType | undefined): Promise<void> {
    return this.run('Не удалось сохранить тип недели. Проверьте, что неделя входит в цикл.', () =>
      this.db.transaction('rw', this.db.cycles, async () => {
        const current = await this.db.cycles.get(id)
        if (!current || !cycleWeeks(current).some((week) => week.monday === date)) {
          throw new Error('Неделя отсутствует в цикле.')
        }
        const overrides = { ...current.overrides }
        if (type === undefined) delete overrides[date]
        else overrides[date] = type
        await this.db.cycles.put(parseCycle({ ...current, overrides }))
      }),
    )
  }

  deleteCycle(id: string): Promise<void> {
    return this.run('Не удалось удалить цикл.', () =>
      this.db.transaction('rw', this.db.cycles, this.db.planned, async () => {
        const rows = await this.db.planned.where('cycleId').equals(id).toArray()
        for (const row of rows) {
          if (row.sessionId) {
            const { cycleId: _cycle, ...remaining } = row
            await this.db.planned.put(remaining)
          } else await this.db.planned.delete(row.id)
        }
        await this.db.cycles.delete(id)
      }))
  }

  private async readLibraryPreferences() {
    const saved = await this.db.libraryPreferences.get('library')
    if (saved) return parseLibraryPreferences(saved)
    const nutrition = await this.db.nutrition.get('nutrition')
    return nutrition?.value.showOnHome === false ? { ...defaultLibraryPreferences,
      panels: defaultLibraryPreferences.panels.map((panel) => panel.id === 'nutrition' ? { ...panel, visible: false } : panel),
    } : defaultLibraryPreferences
  }

  watchLibraryPreferences(onData: (data: LibraryPreferences) => void, onError: (error: unknown) => void) {
    const subscription = liveQuery(() => this.readLibraryPreferences()).subscribe({ next: onData, error: onError })
    return () => subscription.unsubscribe()
  }

  private changeLibraryPreferences(change: (current: LibraryPreferences) => LibraryPreferences) {
    return this.run('Не удалось сохранить настройки библиотеки.', () => this.db.transaction('rw', this.db.libraryPreferences, this.db.nutrition, async () => {
      const next = parseLibraryPreferences(change(await this.readLibraryPreferences()))
      await this.db.libraryPreferences.put({ key: 'library', ...next })
      return next
    }))
  }

  savePeriodScenario(input: Omit<PeriodScenario, 'id'>, id?: string) {
    const scenario = parseScenario({ ...input, id: id ?? newRecordId() })
    return this.changeLibraryPreferences((current) => {
      if (id && !current.scenarios.some((item) => item.id === id)) throw new Error('Сценарий уже удалён.')
      return { ...current, scenarios: id ? current.scenarios.map((item) => item.id === id ? scenario : item) : [...current.scenarios, scenario] }
    })
  }

  deletePeriodScenario(id: string) {
    return this.changeLibraryPreferences((current) => ({ ...current, scenarios: current.scenarios.filter((item) => item.id !== id) }))
  }

  saveActivity(input: Omit<ActivityReference, 'id'>, id?: string) {
    const item = parseActivityReference({ ...input, id: id ?? newRecordId() })
    return this.changeLibraryPreferences((current) => {
      if (id && !current.activities.some((entry) => entry.id === id)) throw new Error('Активность уже удалена.')
      return { ...current, activities: id ? current.activities.map((entry) => entry.id === id ? item : entry) : [...current.activities, item] }
    })
  }

  deleteActivity(id: string) {
    return this.changeLibraryPreferences((current) => ({ ...current, activities: current.activities.filter((item) => item.id !== id) }))
  }

  setCatalogHidden(id: string, hidden: boolean) {
    if (!catalogById.has(id)) throw new Error('Упражнение отсутствует в каталоге.')
    return this.changeLibraryPreferences((current) => ({
      ...current, hiddenCatalog: hidden ? [...new Set([...current.hiddenCatalog, id])] : current.hiddenCatalog.filter((item) => item !== id),
    }))
  }

  saveHomePanels(panels: HomePanel[]) {
    return this.changeLibraryPreferences((current) => ({ ...current, panels }))
  }

  getWorkoutLibrary() {
    return this.run('Не удалось загрузить тренировки.', () =>
      this.db.transaction('r', this.db.exercises, this.db.templates, async () => {
        const [exercises, templates] = await Promise.all([this.db.exercises.toArray(), this.db.templates.toArray()])
        const byName = (a: Exercise | WorkoutTemplate, b: Exercise | WorkoutTemplate) => a.name.localeCompare(b.name, 'ru')
        return { exercises: exercises.sort(byName), templates: templates.sort(byName) }
      }),
    )
  }

  async saveExercise(input: ExerciseDraft, id?: string): Promise<Exercise> {
    const draft = parseExerciseDraft(input)
    return this.run('Не удалось сохранить упражнение.', () =>
      this.db.transaction('rw', this.db.exercises, async () => {
        const current = id === undefined ? undefined : await this.db.exercises.get(id)
        if (id !== undefined && !current) throw new WorkoutRepositoryError('Упражнение уже удалено.')
        const exercise = { ...draft, id: id ?? newRecordId(), archived: current?.archived ?? false }
        await this.db.exercises.put(exercise)
        return exercise
      }),
    )
  }

  addCatalogExercise(id: string, prescription: Prescription) {
    return this.run('Не удалось добавить упражнение из каталога.', () =>
      this.db.transaction('rw', this.db.exercises, async () => {
        const exercise = plannedCatalogExercise(id, prescription)
        const stored = await this.db.exercises.get(id)
        if (!exercise || stored?.archived || (stored && stored.prescription.kind !== prescription.kind)) {
          throw new WorkoutRepositoryError('Упражнение недоступно. Проверьте библиотеку.')
        }
        if (!stored) await this.db.exercises.add(exercise)
        return stored ?? exercise
      }))
  }

  setExerciseArchived(id: string, archived: boolean): Promise<void> {
    return this.run('Не удалось изменить состояние упражнения.', async () => {
      if (!await this.db.exercises.update(id, { archived })) throw new WorkoutRepositoryError('Упражнение уже удалено.')
    })
  }

  deleteExercise(id: string, confirmedTemplateIds: string[] = []): Promise<void> {
    return this.run('Не удалось удалить упражнение.', () =>
      this.db.transaction('rw', [this.db.exercises, this.db.templates, this.db.planned, ...this.progression.tables], async () => {
        const linked = await this.db.templates.filter((template) => template.items.some((item) => item.exerciseId === id) ||
          !!template.pendingWeights?.some((item) => item.exerciseId === id)).toArray()
        if (linked.some((template) => !confirmedTemplateIds.includes(template.id))) {
          throw new WorkoutRepositoryError('Упражнение используется в шаблонах. Откройте окно удаления заново, чтобы проверить список.')
        }
        for (const template of linked) {
          const { pendingWeights, ...base } = template
          const ordered: (WorkoutItem | PendingWeight)[] = [...base.items]
          for (const pending of [...(pendingWeights ?? [])].sort((a, b) => a.order - b.order)) {
            ordered.splice(pending.order, 0, pending)
          }
          const remaining = ordered.filter((item) => item.exerciseId !== id)
          const pending = remaining.flatMap((item, order) => 'order' in item ? [{ ...item, order }] : [])
          const next = { ...base, items: remaining.filter((item): item is WorkoutItem => !('order' in item)),
            ...(pending.length ? { pendingWeights: pending } : {}) }
          await this.progression.templateChanged(template, next)
          await this.db.templates.put(next)
        }
        await this.db.planned.filter((row) => row.status === 'planned' && !!row.extras?.includes(id)).modify((row) => {
          row.extras = row.extras!.filter((entry) => entry !== id)
          if (!row.extras.length) delete row.extras
          const key = plannedExtraKey(id)
          if (row.overrides?.order) row.overrides.order = row.overrides.order.filter((entry) => entry !== key)
          if (row.overrides?.prescriptions) {
            row.overrides.prescriptions = row.overrides.prescriptions.filter((entry) => entry.key !== key)
            if (!row.overrides.prescriptions.length) delete row.overrides.prescriptions
          }
          if (row.overrides && !Object.keys(row.overrides).length) delete row.overrides
        })
        await this.db.exercises.delete(id)
      }),
    )
  }

  deleteTemplate(id: string, replacement?: string): Promise<void> {
    return this.run('Не удалось удалить шаблон.', () =>
      this.db.transaction('rw', [this.db.templates, this.db.cycles, this.db.planned, ...this.progression.tables], async () => {
        if (replacement && (replacement === id || !await this.db.templates.get(replacement))) {
          throw new WorkoutRepositoryError('Выберите существующий шаблон для замены.')
        }
        const rows = await this.db.planned.where('templateId').equals(id).toArray()
        for (const row of rows) {
          if (row.status !== 'planned') continue
          const { positions: _positions, extras: _extras, overrides: _overrides, ...plan } = row
          await this.db.planned.put(replacement ? { ...plan, templateId: replacement, manual: true }
            : { ...plan, status: 'cancelled', manual: true, hidden: true })
        }
        const cycles = await this.db.cycles.toArray()
        for (const cycle of cycles) {
          if (!cycle.schedule?.templates.includes(id)) continue
          const templates = cycle.schedule.templates.flatMap((templateId) => templateId === id ? replacement ? [replacement] : [] : [templateId])
          const { schedule, ...current } = cycle
          await this.db.cycles.put(templates.length ? { ...current, schedule: { ...schedule, templates } } : current)
        }
        const previous = await this.db.templates.get(id)
        if (previous) await this.progression.templateChanged(previous)
        await this.db.templates.delete(id)
      }),
    )
  }

  private async persistTemplate(
    draft: WorkoutDraft, current: WorkoutTemplate | undefined, expected?: WorkoutDraft, id?: string,
  ): Promise<WorkoutTemplate> {
    if (expected && JSON.stringify(current && parseWorkoutDraft(current)) !== JSON.stringify(parseWorkoutDraft(expected))) {
      throw new WorkoutRepositoryError('Шаблон изменился в другом окне. Откройте его заново, чтобы избежать перезаписи.')
    }
    const retained = new Map([...(current?.items ?? []), ...(current?.pendingWeights ?? [])].map((item) => [item.id, item.exerciseId]))
    const pending = draft.pendingWeights ?? []
    const pendingExercises = await this.db.exercises.bulkGet(pending.map((item) => item.exerciseId))
    for (const [index, item] of pending.entries()) {
      const exercise = pendingExercises[index]
      const catalog = catalogById.get(item.exerciseId)
      if (!exercise && (catalog?.stage !== 'strength' || catalog.kind !== item.prescription.kind)) {
        throw new WorkoutRepositoryError('В шаблоне есть удалённое упражнение. Уберите его из списка.')
      }
      if (exercise?.archived && retained.get(item.id) !== item.exerciseId) {
        throw new WorkoutRepositoryError('Архивное упражнение нельзя добавить в шаблон.')
      }
    }
    const exercises = await this.db.exercises.bulkGet(draft.items.map((item) => item.exerciseId))
    for (const [index, item] of draft.items.entries()) {
      const exercise = exercises[index]
      const source = catalogById.get(item.exerciseId)
      if (!exercise && source?.stage === 'strength') {
        const pending = await this.db.exercises.get(source.id)
        if (!pending) await this.db.exercises.add({ ...parseExerciseDraft({ ...source, prescription: item.prescription }),
          id: source.id, archived: false })
        continue
      }
      if (!exercise) throw new WorkoutRepositoryError('В шаблоне есть удалённое упражнение. Уберите его из списка.')
      if (exercise.archived && retained.get(item.id) !== item.exerciseId) {
        throw new WorkoutRepositoryError('Архивное упражнение нельзя добавить в шаблон.')
      }
    }
    const template = { ...draft, id: current?.id ?? id ?? newRecordId() }
    if (current) await this.progression.templateChanged(current, template)
    await this.db.templates.put(template)
    return template
  }

  getExerciseMemory(requests: MemoryRequest[]) {
    return this.run('Не удалось прочитать историю упражнения.', () =>
      this.db.transaction('r', this.memory.tables, () => this.memory.read(requests)))
  }

  private async applyTemplateMemory(template: WorkoutTemplate, choices: Awaited<ReturnType<MemoryStore['verify']>>,
    idMap?: Map<string, string>) {
    if (!choices.length) return template
    const ordered: (WorkoutItem | PendingWeight)[] = [...template.items]
    for (const pending of [...(template.pendingWeights ?? [])].sort((a, b) => a.order - b.order)) ordered.splice(pending.order, 0, pending)
    for (const { request, candidate, replace } of choices) {
      const id = idMap?.get(request.positionId ?? request.key) ?? request.positionId ?? request.key
      const index = ordered.findIndex(item => item.id === id && item.exerciseId === request.exerciseId)
      const position = ordered[index]
      const original = position && ('order' in position ? { ...position.prescription, baseWeight: 0 } : position.prescription)
      if (!position || position.role !== request.role || (!('order' in position) && !replace) || JSON.stringify(parsePrescription(request.prescription)) !== JSON.stringify(original && parsePrescription(original))) {
        throw new WorkoutRepositoryError('Позиция MEMORY изменилась. Откройте предпросмотр заново.')
      }
      const updated = { id, exerciseId: request.exerciseId, ...(position.role ? { role: position.role } : {}),
        ...protectTargetFields(position, !!candidate.reps || !!candidate.plan.workGoals), prescription: parsePrescription(candidate.plan) }
      if (!await this.db.exercises.get(request.exerciseId)) {
        const catalog = plannedCatalogExercise(request.exerciseId, updated.prescription)
        if (!catalog) throw new WorkoutRepositoryError('Упражнение больше недоступно.')
        await this.db.exercises.add(catalog)
      }
      ordered[index] = updated
      await this.progression.adoptMemory(template.id, updated, candidate.reps)
      await this.memory.record(template, request, candidate, 'template', template.id, id)
    }
    const items = ordered.filter((item): item is WorkoutItem => !('order' in item))
    const pendingWeights = ordered.flatMap((item, order) => 'order' in item ? [{ ...item, order }] : [])
    const saved = { id: template.id, ...parseWorkoutDraft({ ...template, items, pendingWeights }) }
    await this.db.templates.put(saved)
    return saved
  }

  private async checkTemplateMemoryRetry(template: WorkoutTemplate, choices: Awaited<ReturnType<MemoryStore['verify']>>) {
    for (const { request, candidate } of choices) {
      const positionId = request.positionId ?? request.key
      const position = template.items.find(item => item.id === positionId && item.exerciseId === request.exerciseId)
      const state = await this.db.progressionStates.get(progressionKey(template.id, positionId))
      if (!position || position.role !== request.role || JSON.stringify(position.prescription) !== JSON.stringify(parsePrescription(candidate.plan)) ||
        JSON.stringify(state?.reps) !== JSON.stringify(candidate.reps)) {
        throw new WorkoutRepositoryError('Цель существующей программы изменилась.')
      }
    }
  }

  async saveTemplate(input: WorkoutDraft, id?: string, expected?: WorkoutDraft, inheritance: MemoryChoice[] = [], requestId?: string): Promise<WorkoutTemplate> {
    const draft = parseWorkoutDraft(input)
    return this.run('Не удалось сохранить шаблон.', () =>
      this.db.transaction('rw', this.memory.tables, async () => {
        const choices = await this.memory.verify(inheritance)
        const current = id === undefined ? undefined : await this.db.templates.get(id)
        if (id !== undefined && !current) throw new WorkoutRepositoryError('Шаблон уже удалён.')
        const retry = !id && requestId ? await this.db.templates.get(requestId) : undefined
        if (retry) { await this.checkTemplateMemoryRetry(retry, choices); return retry }
        return this.applyTemplateMemory(await this.persistTemplate(draft, current, expected, requestId), choices)
      }),
    )
  }

  saveTemplateItems(id: string, items: WorkoutItem[], expected: WorkoutDraft, pendingWeights = expected.pendingWeights): Promise<WorkoutTemplate> {
    return this.run('Не удалось сохранить состав шаблона.', () =>
      this.db.transaction('rw', [this.db.exercises, this.db.templates, ...this.progression.tables], async () => {
        const current = await this.db.templates.get(id)
        if (!current) throw new WorkoutRepositoryError('Шаблон уже удалён.')
        return this.persistTemplate(parseWorkoutDraft({ ...current, items, pendingWeights }), current, expected)
      }),
    )
  }

  copyTemplate(id: string, inheritance: MemoryChoice[] = [], expected?: WorkoutTemplate, requestId?: string): Promise<WorkoutTemplate> {
    return this.run('Не удалось скопировать шаблон.', () =>
      this.db.transaction('rw', this.memory.tables, async () => {
        const current = await this.db.templates.get(id)
        if (!current || (expected && JSON.stringify(current) !== JSON.stringify(expected))) throw new WorkoutRepositoryError('Исходный шаблон изменился.')
        const choices = await this.memory.verify(inheritance)
        const retry = requestId && await this.db.templates.get(requestId)
        if (retry) return retry
        const ids = new Map([...current.items, ...(current.pendingWeights ?? [])].map(item => [item.id, newRecordId()]))
        const copy = {
          ...current, id: requestId ?? newRecordId(), name: `${current.name.slice(0, 112)} (копия)`,
          items: current.items.map((item) => ({ ...item, id: ids.get(item.id)! })),
          ...(current.pendingWeights ? { pendingWeights: current.pendingWeights.map(item => ({ ...item, id: ids.get(item.id)! })) } : {}),
        }
        await this.db.templates.add(copy)
        return this.applyTemplateMemory(copy, choices, ids)
      }),
    )
  }

  getActiveSession() {
    return this.run('Не удалось прочитать активную тренировку.', () => this.db.sessions.get({ activeKey: 'current' }))
  }

  getSession(id: string) {
    return this.run('Не удалось прочитать тренировку.', async () => {
      const session = await this.db.sessions.get(id)
      if (!session || session.endedAt === null || session.exercises.every(exercise => exercise.origin)) return session
      return this.db.transaction('rw', [this.db.sessions, this.db.planned, this.db.templates, ...this.progression.tables], async () => {
        const saved = await this.db.sessions.get(id)
        return saved && this.restorePlannedOrigins(saved)
      })
    })
  }

  private async restorePlannedOrigins(session: WorkoutSession) {
    if (session.endedAt === null || session.exercises.every(exercise => exercise.origin)) return session
    const plan = await this.db.planned.get({ sessionId: session.id })
    if (!plan?.overrides?.prescriptions || plan.templateId !== session.templateId) return session
    const template = await this.db.templates.get(session.templateId)
    if (!template) return session
    const composition = plannedComposition(template, plan)
    const overrides = new Map(plan.overrides.prescriptions.map(entry => [entry.key, entry]))
    const occupied = new Set(session.exercises.flatMap(exercise => exercise.origin ? [exercise.origin.positionId] : []))
    const candidates = session.exercises.flatMap(exercise => {
      if (exercise.origin || plan.extras?.includes(exercise.exerciseId)) return []
      const base = JSON.stringify(exercise.base)
      const matches = composition.filter(row => row.exerciseId === exercise.exerciseId &&
        JSON.stringify(overrides.get(row.key)?.value) === base)
      const match = matches.length === 1 ? matches[0] : undefined
      const position = match?.position
      const override = match && overrides.get(match.key)
      return position && override?.exerciseId === exercise.exerciseId && !occupied.has(position.id)
        ? [{ exercise, position, override }] : []
    })
    const byId = new Map(session.exercises.map(exercise => [exercise.id, exercise]))
    const recovered = []
    for (const { exercise, position, override } of candidates) {
      if (candidates.some(other => other.exercise.id !== exercise.id && other.position.id === position.id)) continue
      const programBasis = progressionBasis(position.prescription)
      const state = await this.db.progressionStates.get(progressionKey(template.id, position.id))
      const valid = state?.basis === programBasis && state.exerciseId === exercise.exerciseId ? state : undefined
      const original = adjustPrescription(override.value, session.week)
      const required = exercise.sets.filter(set => set.kind === 'work').slice(0, original.workSets).map(({ id }, index) => {
        const { target } = newSet(original, 'work', id, index)
        const goalReps = override.reps?.[index]
        return { id, target: goalReps !== undefined && !original.workGoals ? { ...target, goalReps } : target }
      })
      if (!required.length) continue
      const restored = { ...exercise, origin: { positionId: position.id, programBasis, required,
        policy: valid?.policy ?? { ...defaultPolicy }, ...(valid ? { generation: valid.generation } : {}) } }
      byId.set(exercise.id, restored)
      recovered.push(restored)
    }
    if (!recovered.length) return session
    const exercises = [...byId.values()]
    const restored = { ...session, exercises }
    await this.db.sessions.update(session.id, { exercises })
    await this.progression.recordRecovered(restored, recovered)
    return restored
  }

  getSessionHistory() {
    return this.run('Не удалось загрузить историю.', async () => {
      const entries = await this.db.sessions.filter((session) => session.endedAt !== null).toArray()
      return entries.sort((a, b) => workoutDate(b).localeCompare(workoutDate(a)) || b.startedAt - a.startedAt || a.id.localeCompare(b.id))
    })
  }

  getScheduleData() {
    return this.run('Не удалось прочитать расписание.', () =>
      this.db.transaction('r', [this.db.planned, this.db.templates, this.db.exercises, this.db.cycles, this.db.sessions], async () => {
        const [allPlans, templates, exercises, cycles, sessions] = await Promise.all([
          this.db.planned.toArray(), this.db.templates.toArray(),
          this.db.exercises.toArray(), this.db.cycles.toArray(), this.db.sessions.toArray(),
        ])
        return { planned: allPlans.filter((row) => !row.hidden), allPlans, templates, exercises, cycles, sessions }
      }))
  }

  watchSchedule(onData: (data: Awaited<ReturnType<AtlasRepository['getScheduleData']>>) => void, onError: (error: unknown) => void) {
    const subscription = liveQuery(() => this.getScheduleData()).subscribe({ next: onData, error: onError })
    return () => subscription.unsubscribe()
  }

  private async reconcileSchedule(cycle: TrainingCycle, settings: CycleSchedule, today = todayDate()) {
    const templates = await this.db.templates.toArray()
    if (!settings.rotation && settings.templates.some((id) => !templates.some((template) => template.id === id && canRun(template)))) {
      throw new WorkoutRepositoryError('Для расписания нужны существующие непустые шаблоны.')
    }
    const existing = await this.db.planned.where('cycleId').equals(cycle.id).toArray()
    const protectedRows = existing.filter((row) => row.manual || row.trialWeights ||
      row.overrides?.prescriptions?.some(entry => entry.oracle) || row.status !== 'planned' || row.date < today)
    const ids = new Set(protectedRows.map((row) => row.id))
    const proposals = generateSchedule(cycle, settings, today, templates)
    const byId = new Map(proposals.map((row) => [row.id, row.date]))
    const existingById = new Map(existing.map((row) => [row.id, row]))
    const occupied = new Map<string, number>()
    for (const row of protectedRows) {
      if (!row.hidden && row.source === 'automatic' && byId.get(row.id) !== row.date) {
        occupied.set(row.date, (occupied.get(row.date) ?? 0) + 1)
      }
    }
    const generated = proposals.filter((row) => {
      if (ids.has(row.id)) return false
      if (existingById.get(row.id)?.date === row.date) return true
      const count = occupied.get(row.date) ?? 0
      if (!count) return true
      occupied.set(row.date, count - 1)
      return false
    })
    const generatedIds = new Set(generated.map((row) => row.id))
    await this.db.planned.bulkDelete(existing.filter((row) => !ids.has(row.id) && !generatedIds.has(row.id)).map((row) => row.id))
    await this.db.planned.bulkPut(generated)
  }

  saveSchedule(cycleId: string, input: CycleSchedule, frequency?: number, inheritance: MemoryChoice[] = [], expected?: TrainingCycle): Promise<void> {
    return this.run('Не удалось сохранить расписание.', () =>
      this.db.transaction('rw', [this.db.cycles, this.db.planned, ...this.memory.tables], async () => {
        const cycle = await this.db.cycles.get(cycleId)
        const schedule = parseSchedule(input)
        if (!cycle || schedule.first < cycle.start || schedule.first > cycle.end) {
          throw new WorkoutRepositoryError('Первая тренировка должна входить в даты цикла.')
        }
        const updated = parseCycle({ ...cycle, frequency: frequency ?? cycle.frequency, schedule })
        if (expected && JSON.stringify(expected) !== JSON.stringify(cycle) && JSON.stringify(updated) !== JSON.stringify(cycle)) {
          throw new WorkoutRepositoryError('Цикл уже изменился.')
        }
        await this.reconcileSchedule(updated, schedule)
        const choices = await this.memory.verify(inheritance)
        const plans = choices.length ? await this.db.planned.where('cycleId').equals(cycleId).toArray() : []
        const groups = new Map<string, typeof choices>()
        for (const choice of choices) {
          const { request } = choice
          const plan = plans.find(row => row.date === request.date && row.templateId === request.templateId &&
            row.cycleId === request.cycleId && row.status === 'planned' && !row.hidden)
          if (!plan) throw new WorkoutRepositoryError('Занятие цикла изменилось.')
          groups.set(plan.id, [...(groups.get(plan.id) ?? []), choice])
        }
        for (const [planId, entries] of groups) {
          const plan = plans.find(row => row.id === planId)!
          const template = (await this.db.templates.get(plan.templateId))!
          const overrides = [...(plan.overrides?.prescriptions ?? [])]
          for (const { request, candidate } of entries) {
            const item = template.items.find(row => row.id === request.positionId && row.exerciseId === request.exerciseId)
            if (!item || item.role !== request.role || JSON.stringify(item.prescription) !== JSON.stringify(request.prescription) ||
              (plan.positions && !plan.positions.includes(item.id)) || plan.trialWeights?.positions.some(row => row.id === item.id)) {
              throw new WorkoutRepositoryError('Позиция цикла уже изменена.')
            }
            const key = plannedPositionKey(item.id)
            const override = { key, exerciseId: item.exerciseId, value: parsePrescription(candidate.plan), ...(candidate.reps ? { reps: candidate.reps } : {}) }
            const prior = overrides.find(row => row.key === key)
            if (prior && JSON.stringify(prior) !== JSON.stringify(override)) throw new WorkoutRepositoryError('У позиции уже есть индивидуальная цель.')
            if (!prior) overrides.push(override)
            await this.memory.record(template, request, candidate, 'plan', plan.id, item.id)
          }
          await this.db.planned.put(parsePlanned({ ...plan, manual: true, overrides: { ...plan.overrides, prescriptions: overrides } }))
        }
        await this.db.cycles.put(updated)
      }))
  }

  savePlanned(input: PlannedInput, expected?: PlannedWorkout,
    options: { allowSameDay?: boolean; requestId?: string; shiftFuture?: boolean; reuseSame?: boolean; refreshRotation?: boolean; expectedTemplate?: WorkoutTemplate; requireIdle?: boolean; goalEdits?: { key: string; token: string }[]; inheritance?: MemoryChoice[] } = {}) {
    return this.run('Не удалось сохранить занятие.', () =>
      this.db.transaction('rw', [this.db.cycles, this.db.planned, this.db.nextGoals, ...this.memory.tables], async () => {
        if (options.requireIdle && await this.db.sessions.get({ activeKey: 'current' })) {
          throw new WorkoutRepositoryError('Завершите текущую тренировку, чтобы запланировать следующую.')
        }
        const retry = !expected && options.requestId ? await this.db.planned.get(options.requestId) : undefined
        if (retry && !retry.hidden && retry.templateId === input.templateId && retry.date === input.date && retry.cycleId === input.cycleId) return retry
        if (retry) throw new WorkoutRepositoryError('Это предложение уже обработано.')
        const previous = expected && await this.db.planned.get(expected.id)
        if (expected && (!previous || JSON.stringify(previous) !== JSON.stringify(expected) || previous.status !== 'planned')) {
          throw new WorkoutRepositoryError('Запись изменилась. Откройте расписание заново.')
        }
        const template = await this.db.templates.get(input.templateId)
        const cycle = input.cycleId ? await this.db.cycles.get(input.cycleId) : undefined
        if (input.cycleId && (!cycle || input.date < cycle.start || input.date > cycle.end)) {
          throw new WorkoutRepositoryError('Дата должна входить в тренировочный цикл.')
        }
        if (options.expectedTemplate && JSON.stringify(template) !== JSON.stringify(options.expectedTemplate)) {
          throw new WorkoutRepositoryError('Шаблон изменился. Откройте редактор заново.')
        }
        const composition = template && plannedComposition(includePendingPositions(template), input)
        const keys = new Set(composition?.map(({ key }) => key))
        if (!template || !composition || input.positions?.some((id) => !template.items.some((item) => item.id === id) && !template.pendingWeights?.some(item => item.id === id)) ||
          input.overrides?.order?.some((key) => !keys.has(key)) ||
          input.overrides?.prescriptions?.some(({ key, exerciseId }) => !composition.some((row) => row.key === key && row.exerciseId === exerciseId)) ||
          !presentPhases(plannedStages(template, input.overrides), !!composition.length).length) {
          throw new WorkoutRepositoryError('Проверьте состав и этапы занятия.')
        }
        const stored = await this.db.exercises.bulkGet(composition.map(({ exerciseId }) => exerciseId))
        const prescriptions = new Map(input.overrides?.prescriptions?.map((entry) => [entry.key, entry]))
        if (composition.length > 100 || composition.some(({ exerciseId, key, position }, index) => {
          const value = prescriptions.get(key)?.value
          const pending = template.pendingWeights?.some(item => item.id === position?.id)
          const source = stored[index] ?? ((!position || pending) && plannedCatalogExercise(exerciseId, value ?? position?.prescription))
          return !source || (value && value.kind !== (position?.prescription ?? source.prescription).kind)
        })) {
          throw new WorkoutRepositoryError('Проверьте упражнения и их параметры. Допустимо до 100 упражнений в занятии.')
        }
        const clash = await this.db.planned.filter((row) => row.date === input.date && row.cycleId === input.cycleId &&
          row.id !== previous?.id && !row.hidden && (row.status === 'planned' || row.status === 'active') &&
          (input.cycleId !== undefined || row.templateId === input.templateId)).first()
        if (clash && !previous && options.reuseSame && clash.templateId === input.templateId) return clash
        if (clash && !options.allowSameDay && !(previous?.date === input.date && previous.templateId === input.templateId)) throw new WorkoutRepositoryError('На эту дату уже есть занятие. Если это отдельная тренировка, подтвердите добавление второго занятия.')
        const plan = parsePlanned({ ...(previous?.templateId === input.templateId && previous?.trialWeights?.positions.some(({ id }) => !input.positions || input.positions.includes(id)) ? {
          trialWeights: { ...previous.trialWeights, positions: previous.trialWeights.positions.filter(({ id }) => !input.positions || input.positions.includes(id)) },
        } : {}), ...input, id: previous?.id ?? options.requestId ?? newRecordId(), status: 'planned',
          source: previous?.source ?? (options.requestId?.startsWith('auto:') ? 'automatic' : 'manual'), manual: true })
        for (const { request, candidate, replace } of await this.memory.verify(options.inheritance ?? [])) {
          const override = plan.overrides?.prescriptions?.find(row => row.key === request.key && row.exerciseId === request.exerciseId)
          const target = composition.find(row => row.key === request.key && row.exerciseId === request.exerciseId)
          const locked = target?.position || previous?.overrides?.prescriptions?.some(row => row.key === request.key)
          if (!target || target.position?.id !== request.positionId || target.position?.role !== request.role || (locked && !replace) || plan.date !== request.date || plan.templateId !== request.templateId || plan.cycleId !== request.cycleId || !override ||
            JSON.stringify(override.value) !== JSON.stringify(parsePrescription(candidate.plan)) || JSON.stringify(override.reps) !== JSON.stringify(candidate.reps)) {
            throw new WorkoutRepositoryError('Цель или назначение MEMORY изменилось.')
          }
          await this.memory.record(template, request, candidate, 'plan', plan.id, request.positionId ?? request.exerciseId)
        }
        for (const { key, token } of options.goalEdits ?? []) {
          // A direct edit in preparation supersedes the pending decision for this position only.
          const pending = await this.db.nextGoals.get({ token })
          const edited = plan.overrides?.prescriptions?.find(entry => entry.key === key && entry.exerciseId === pending?.exerciseId)
          if (!pending || !edited?.fixedTarget || (pending.positionId &&
            (pending.templateId !== plan.templateId || plannedPositionKey(pending.positionId) !== key))) throw new WorkoutRepositoryError('Цель изменилась. Откройте занятие заново.')
          await this.db.nextGoals.delete(pending.id)
        }
        await this.db.planned.put(plan)
        if (previous && cycle && options.shiftFuture) await this.shiftFuturePlans(cycle, previous, plan.date)
        if (cycle?.schedule?.rotation && options.refreshRotation) await this.reconcileSchedule(cycle, cycle.schedule)
        return plan
      }))
  }

  private async shiftFuturePlans(cycle: TrainingCycle, moved: PlannedWorkout, destination: string) {
    const delta = dayNumber(destination) - dayNumber(moved.date)
    if (!delta || destination < cycle.start || destination > cycle.end) return
    const rows = await this.db.planned.where('cycleId').equals(cycle.id).toArray()
    const occupied = new Map<string, number>()
    for (const row of rows) occupied.set(row.date, (occupied.get(row.date) ?? 0) + 1)
    const threshold = moved.date > todayDate() ? moved.date : todayDate()
    const candidates = rows.filter((row) => row.date > threshold && row.source === 'automatic' && !row.manual && row.status === 'planned' && row.id !== moved.id)
      .sort((a, b) => delta > 0 ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date))
    for (const row of candidates) {
      const date = dayString(dayNumber(row.date) + delta)
      if (date < todayDate() || date < cycle.start || date > cycle.end || occupied.get(date)) continue
      occupied.set(row.date, (occupied.get(row.date) ?? 1) - 1)
      occupied.set(date, 1)
      // The user approved moving these dates. Preserve them on the next generation.
      await this.db.planned.put({ ...row, date, manual: true })
    }
  }

  confirmNextWorkout(sessionId: string, cycleId: string, date: string, templateId: string, expected?: PlannedWorkout, requestId?: string) {
    if (expected && expected.date === date && expected.templateId === templateId) {
      return this.run('Не удалось подтвердить занятие.', () =>
        this.db.transaction('r', [this.db.planned, this.db.sessions], async () => {
          if (await this.db.sessions.get({ activeKey: 'current' })) {
            throw new WorkoutRepositoryError('Завершите текущую тренировку, чтобы запланировать следующую.')
          }
          const row = await this.db.planned.get(expected.id)
          if (!row || row.status !== 'planned' || row.date !== date || row.templateId !== templateId) {
            throw new WorkoutRepositoryError('Расписание изменилось. Откройте предложение заново.')
          }
          return row
        }))
    }
    const preserve = expected?.templateId === templateId
    return this.savePlanned({ cycleId, date, templateId,
      ...(preserve && expected.positions ? { positions: expected.positions } : {}),
      ...(preserve && expected.extras ? { extras: expected.extras } : {}),
      ...(preserve && expected.overrides ? { overrides: expected.overrides } : {}),
    }, expected, { requestId: requestId ?? 'next:' + sessionId, reuseSame: true, refreshRotation: !expected, requireIdle: true })
  }

  async nextWorkoutFor(session: WorkoutSession) {
    const data = await this.getScheduleData()
    const linked = data.planned.find((plan) => plan.sessionId === session.id)
    const date = workoutDate(session)
    const today = todayDate()
    const cycle = data.cycles.find((item) => item.id === (linked?.cycleId ?? session.week?.cycleId))
      ?? data.cycles.filter((item) => item.start <= date && date <= item.end).sort((a, b) => b.start.localeCompare(a.start))[0]
    if (!cycle || cycle.end < today) return { ...data, cycle, suggestion: undefined }
    return { ...data, cycle, suggestion: suggestedWorkout(cycle, session, data.allPlans, data.templates, today) }
  }

  watchNextWorkout(
    session: WorkoutSession,
    onData: (data: Awaited<ReturnType<AtlasRepository['nextWorkoutFor']>>) => void,
    onError: (error: unknown) => void,
  ) {
    const subscription = liveQuery(() => this.nextWorkoutFor(session)).subscribe({ next: onData, error: onError })
    return () => subscription.unsubscribe()
  }

  saveWorkoutDraftWithExercises(input: WorkoutDraft, additions: Exercise[]): Promise<WorkoutTemplate> {
    const draft = parseWorkoutDraft(input)
    return this.run('Не удалось сохранить заготовку.', () =>
      this.db.transaction('rw', this.db.exercises, this.db.templates, async () => {
        const used = new Set(draft.items.map((item) => item.exerciseId))
        for (const exercise of additions.filter((item) => used.has(item.id))) {
          const saved = await this.db.exercises.get(exercise.id)
          if (!saved) await this.db.exercises.add({ ...parseExerciseDraft(exercise), id: exercise.id, archived: false })
        }
        return this.persistTemplate(draft, undefined)
      }))
  }

  updatePlannedStatus(expected: PlannedWorkout, action: 'skipped' | 'cancelled' | 'delete') {
    return this.run('Не удалось изменить расписание.', () =>
      this.db.transaction('rw', this.db.planned, async () => {
        const current = await this.db.planned.get(expected.id)
        if (!current || current.sessionId || JSON.stringify(current) !== JSON.stringify(expected)) {
          throw new WorkoutRepositoryError('Запись изменилась или связана с результатом.')
        }
        if (action === 'delete' && current.source === 'manual') await this.db.planned.delete(current.id)
        else await this.db.planned.put({ ...current, manual: true, status: action === 'delete' ? 'cancelled' : action,
          ...(action === 'delete' ? { hidden: true } : {}) })
      }))
  }

  getNextGoals() {
    return this.run('Не удалось прочитать цели.', () => this.db.nextGoals.toArray())
  }

  getGoalOptions(session: WorkoutSession) {
    return this.run('Не удалось прочитать цели.', () => this.db.transaction('r',
      [this.db.nextGoals, this.db.templates, this.db.progressionStates, this.db.exercises, this.db.planned, this.db.progressionRecords, this.db.progressionHistory], async () => {
        const [template, goals, states, planned, records, changes] = await Promise.all([this.db.templates.get(session.templateId),
          this.db.nextGoals.toArray(), this.db.progressionStates.where('templateId').equals(session.templateId).toArray(),
          this.db.planned.where('templateId').equals(session.templateId).toArray(),
          this.db.progressionRecords.where('sourceId').equals(session.id).toArray(),
          this.db.progressionHistory.where('templateId').equals(session.templateId).toArray()])
        const upcoming = planned.filter(row => row.status === 'planned' && !row.hidden && row.date >= todayDate())
          .sort((a, b) => a.date.localeCompare(b.date))
        return Promise.all(session.exercises.map(async exercise => {
          const key = sourceKey(session, exercise)
          const goal = goals.find(row => row.id === key)
          const item = template?.items.find(row => row.id === exercise.origin?.positionId && row.exerciseId === exercise.exerciseId)
          const state = states.find(row => row.positionId === item?.id)
          const original = item && await this.db.exercises.get(item.exerciseId)
          const program = item && original && key === goalKey(original.id, original.equipment, item.prescription, session.templateId, item.id)
            ? { plan: item.prescription, basis: progressionBasis(item.prescription), generation: state?.generation } : undefined
          const date = template && item && upcoming.find(row => plannedComposition(template, row)
            .some(part => part.position?.id === item.id && part.exerciseId === item.exerciseId))?.date
          const record = records.find(row => row.sourceExerciseId === exercise.id)
          const last = item && changes.filter(row => row.positionId === item.id && row.exerciseId === exercise.exerciseId)
            .sort((a,b) => b.at - a.at)[0]
          const inProgram = !!program && last?.sessionId === session.id && (last.source === 'manual' || last.source === 'recommendation')
          const outdated = !!record && (record.status !== 'pending' || !!record.needsReview || !program || record.generation !== program.generation)
          return { exerciseId: exercise.id, key, goal, program, date, inProgram, outdated }
        }))
      }))
  }

  saveNextGoals(sessionId: string, revision: number, choices: GoalChoice[]) {
    return this.run('Не удалось сохранить цели.', () => this.db.transaction('rw',
      [this.db.nextGoals, this.db.sessions, this.db.exercises, this.db.templates, ...this.progression.tables], async () => {
        const session = await this.db.sessions.get(sessionId)
        if (!session || session.revision !== revision) throw new WorkoutRepositoryError('Результат изменился. Откройте тренировку заново.')
        for (const choice of choices) {
          const exercise = session.exercises.find(item => item.id === choice.exerciseId)
          if (!exercise) throw new WorkoutRepositoryError('Упражнение удалено.')
          const id = sourceKey(session, exercise)
          const current = await this.db.nextGoals.get(id)
          if ((current?.token ?? null) !== choice.expected) throw new WorkoutRepositoryError('Цель уже изменилась. Обновите страницу.')
          const positionId = exercise.origin?.positionId
          if (choice.scope === 'program') {
            if (!positionId) throw new WorkoutRepositoryError('Сначала добавьте упражнение в программу.')
            const { item, state } = await this.progression.forPosition(session.templateId, positionId)
            const original = await this.db.exercises.get(exercise.exerciseId)
            if (!item || !original || item.exerciseId !== original.id || progressionBasis(item.prescription) !== choice.basis ||
              state?.generation !== choice.generation || goalKey(original.id, original.equipment, item.prescription, session.templateId, positionId) !== id) {
              throw new WorkoutRepositoryError('Программа изменилась. Проверьте позицию заново.')
            }
            await this.progression.replaceTargets(session.templateId, positionId, goalPlan(item.prescription, choice.goals), sessionId)
            await this.db.nextGoals.delete(id)
          } else {
            await this.db.nextGoals.put(parseNextGoal({ id, token: newRecordId(), exerciseId: exercise.exerciseId,
              equipment: exercise.equipment, plan: goalPlan(exercise.base, choice.goals),
              ...(positionId ? { templateId: session.templateId, positionId } : {}), sourceSessionId: sessionId, sourceExerciseId: exercise.id }))
          }
        }
      }))
  }

  private async resolvePlan(template: WorkoutTemplate, now: number, guided: boolean, date: string | undefined, plan?: PlannedInput & Pick<PlannedWorkout, 'trialWeights'>, preview = false, projection?: { positionId: string; state?: ProgressionState }, allowPending = false,
    editedTokens: readonly string[] = []) {
    if (template.pendingWeights?.length && !allowPending) {
      throw new WorkoutRepositoryError('Укажите стартовые веса в разделе «Тренировки».')
    }
    const pending = new Set(template.pendingWeights?.map(({ id }) => id))
    template = includePendingPositions(template)
    const composition = plannedComposition(template, plan).filter(({ position }) => !projection || position?.id === projection.positionId)
    const [nextGoals, library, cycles, states] = await Promise.all([
      this.db.nextGoals.toArray(),
      this.db.exercises.bulkGet(composition.map(({ exerciseId }) => exerciseId)),
      plan?.cycleId ? this.db.cycles.get(plan.cycleId).then((cycle) => cycle ? [cycle] : []) : this.db.cycles.toArray(),
      this.db.progressionStates.where('templateId').equals(template.id).toArray(),
    ])
    const overrides = new Map(plan?.overrides?.prescriptions?.map((entry) => [entry.key, entry]))
    for (const [key, entry] of overrides) {
      if (!entry.oracle) continue
      const index = composition.findIndex(row => row.key === key)
      const destination = composition[index]?.position?.prescription ?? library[index]?.prescription
      const source = await this.db.sessions.get(entry.oracle.sessionId)
      if (!destination || progressionBasis(destination) !== entry.oracle.basis ||
        !source || source.endedAt === null || source.revision !== entry.oracle.revision) overrides.delete(key)
    }
    const earlier = preview && date && nextGoals.length ? (await this.db.planned.where('templateId').equals(template.id).toArray())
      .filter(row => row.status === 'planned' && !row.hidden && row.date >= todayDate() && row.date < date)
      .flatMap(row => plannedComposition(template, row)) : []
    const used = new Set<string>()
    const occupied = new Set(template.items.map(({ id }) => id))
    const resolved = composition.flatMap(({ exerciseId, key, position }, index) => {
      const entry = overrides.get(key)
      const override = entry?.exerciseId === exerciseId ? entry.value : undefined
      const exercise = library[index] ?? (!position || pending.has(position.id) ? plannedCatalogExercise(exerciseId, position?.prescription ?? override) : undefined)
      if (!exercise && position) throw new WorkoutRepositoryError('В шаблоне отсутствует упражнение.')
      if (!exercise) return []
      let id = position?.id ?? key
      if (!position) {
        while (occupied.has(id)) id = '_' + id
        occupied.add(id)
      }
      const baseline = position?.prescription ?? exercise.prescription
      const keyForPosition = goalKey(exerciseId, exercise.equipment, baseline, position ? template.id : undefined, position?.id)
      const shared = goalKey(exerciseId, exercise.equipment, baseline)
      const saved = nextGoals.find(row => row.id === keyForPosition) ?? nextGoals.find(row => row.id === shared)
      const compatible = !override || goalKey(exerciseId, exercise.equipment, override) === shared
      const target = saved && !editedTokens.includes(saved.token) && !used.has(saved.token) && compatible &&
        !earlier.some(row => row.exerciseId === exerciseId && (!saved.positionId || row.position?.id === saved.positionId)) ? saved : undefined
      if (target) used.add(target.token)
      const prescription = target ? goalPlan(override && !entry?.oracle ? override : baseline, target.plan.workGoals!) : override?.kind === baseline.kind ? override : baseline
      const reps = override === prescription ? entry?.reps : undefined
      const fixedTarget = !!target || !!entry?.fixedTarget && override === prescription
      const countOnly = position && entry?.carryWorkSets && !reps && prescription.workSets !== baseline.workSets &&
        JSON.stringify(prescription) === JSON.stringify(withWorkSetCount(baseline, prescription.workSets))
      return [{ item: { id, exerciseId, prescription, ...(position?.role ? { role: position.role } : {}) }, exercise, position, baseline, reps, countOnly, fixedTarget, token: target?.token, local: !position || prescription !== baseline }]
    })
    const stages = plannedStages(template, plan?.overrides)
    const phases = presentPhases(stages, !!resolved.length)
    if (!phases.length) throw new WorkoutRepositoryError('Добавьте хотя бы один этап тренировки.')
    let index = 0
    const makeId = preview ? () => String(++index) : newRecordId
    const inherited = new Set(resolved.filter(({ local }) => !local).map(({ item }) => item.id))
    const localGoals = resolved.flatMap(({ item, reps }) => reps ? [{
      id: progressionKey(template.id, item.id), templateId: template.id, positionId: item.id, exerciseId: item.exerciseId,
      basis: progressionBasis(item.prescription), generation: 'planned', policy: defaultPolicy, reps,
    }] : [])
    const session = createSession({ ...template, stages, items: resolved.map(({ item }) => item) },
      resolved.map(({ exercise }) => exercise), cycles, now, makeId, states.filter(({ positionId }) => inherited.has(positionId) && positionId !== projection?.state?.positionId)
        .concat(projection?.state && inherited.has(projection.positionId) ? [projection.state] : [], localGoals),
      guided || (!resolved.length && phases.length > 0), date,
      new Set(resolved.filter(row => row.fixedTarget).map(row => row.item.id)))
    session.exercises = session.exercises.map((exercise, index) => {
      const { item, local, position, baseline, countOnly, fixedTarget, token } = resolved[index]!
      if (token) exercise = { ...exercise, nextGoalToken: token }
      if (!fixedTarget && position && pending.has(position.id)) return { ...exercise, starterPositionId: position.id,
        sets: exercise.sets.map(({ target: { weight: _weight, ...target }, ...row }) => ({ ...row, target })) }
      const trial = !fixedTarget && position && plan?.trialWeights?.positions.find(({ id }) => id === position.id)
      const adjusted = trial && !item.prescription.workGoals && 'baseWeight' in item.prescription && 'baseWeight' in baseline &&
        item.prescription.baseWeight === baseline.baseWeight && item.prescription.unit === baseline.unit
        ? withWorkingWeight(exercise, trial.weight) : exercise
      if (countOnly && adjusted.origin) {
        const state = states.find((row) => row.positionId === item.id && row.exerciseId === item.exerciseId &&
          row.basis === progressionBasis(baseline))
        const originalPlan = adjustPrescription(baseline, session.week)
        const originalSets = adjusted.origin.required
        const required = Array.from({ length: originalPlan.workSets }, (_, index) => {
          const { id, target } = originalSets[index] ?? newSet(originalPlan, 'work', newRecordId(), index)
          const goalReps = state?.reps?.[index]
          return { id, target: goalReps === undefined ? target : { ...target, goalReps } }
        })
        const originalTargets = new Map(required.map(({ id, target }) => [id, target.goalReps]))
        const sets = adjusted.sets.map((set) => {
          const goalReps = originalTargets.get(set.id)
          return goalReps === undefined ? set : { ...set, target: { ...set.target, goalReps } }
        })
        return {
          ...adjusted, base: baseline, sets,
          origin: { positionId: item.id, required, policy: state?.policy ?? { ...defaultPolicy },
            ...(state ? { generation: state.generation } : {}) },
        }
      }
      if (!position) delete adjusted.origin
      else if (local && adjusted.origin) {
        const programBasis = progressionBasis(baseline)
        const state = states.find(row => row.positionId === position.id && row.exerciseId === item.exerciseId && row.basis === programBasis)
        const { generation: _plannedGeneration, ...origin } = adjusted.origin
        return { ...adjusted, origin: { ...origin, programBasis, policy: state?.policy ?? { ...defaultPolicy },
          ...(state ? { generation: state.generation } : {}) } }
      }
      return adjusted
    })
    return session
  }

  previewPlannedDraft(input: PlannedInput, expected?: PlannedWorkout, editedTokens: readonly string[] = []) {
    return this.run('Не удалось рассчитать план занятия.', () =>
      this.db.transaction('r', [this.db.sessions, this.db.planned, this.db.templates, this.db.exercises, this.db.cycles, this.db.nextGoals, this.db.progressionStates], async () => {
        const template = await this.db.templates.get(input.templateId)
        if (!template) throw new WorkoutRepositoryError('Шаблон уже удалён.')
        return this.resolvePlan(template, Date.now(), true, input.date, {
          ...input, ...(expected?.templateId === input.templateId && expected.trialWeights ? { trialWeights: expected.trialWeights } : {}),
        }, true, undefined, false, editedTokens)
      }))
  }

  previewPlanned(id: string, allowPending = false) {
    return this.run('Не удалось рассчитать план занятия.', () =>
      this.db.transaction('r', [this.db.sessions, this.db.planned, this.db.templates, this.db.exercises, this.db.cycles, this.db.nextGoals, this.db.progressionStates], async () => {
        const plan = await this.db.planned.get(id)
        if (!plan || plan.status !== 'planned') return
        const template = await this.db.templates.get(plan.templateId)
        if (!template) return
        return this.resolvePlan(template, Date.now(), true, plan.date, plan, true, undefined, allowPending)
      }))
  }

  startSession(templateId: string, now = Date.now(), guided = false, date?: string, plannedId?: string,
    options: { move?: boolean; shiftFuture?: boolean; requestId?: string; expected?: PlannedWorkout } = {}): Promise<WorkoutSession> {
    return this.run('Не удалось начать тренировку.', () =>
      this.db.transaction('rw', [this.db.sessions, this.db.planned, this.db.templates, this.db.exercises, this.db.cycles, this.db.nextGoals, this.db.progressionStates], async () => {
        const plan = plannedId ? await this.db.planned.get(plannedId) : undefined
        if (plannedId && (!plan || plan.templateId !== templateId)) throw new WorkoutRepositoryError('Запись расписания изменилась.')
        if (plan?.sessionId) {
          const linked = await this.db.sessions.get(plan.sessionId)
          if (linked) return linked
        }
        if (options.requestId) {
          const prior = await this.db.sessions.get(options.requestId)
          if (prior) return prior
        }
        const current = await this.db.sessions.get({ activeKey: 'current' })
        if (current) return current
        if (plan && options.expected && JSON.stringify(plan) !== JSON.stringify(options.expected)) {
          throw new WorkoutRepositoryError('Занятие изменилось в календаре. Откройте его заново.')
        }
        if (plan && plan.status !== 'planned') throw new WorkoutRepositoryError('Занятие закрыто.')
        const assigned = options.move && date ? date : plan?.date ?? date
        if (assigned !== undefined && (!isDate(assigned) || assigned > todayDate(new Date(now)))) {
          throw new WorkoutRepositoryError('Будущую тренировку можно запланировать на календаре.')
        }
        const template = templateId ? await this.db.templates.get(templateId) : undefined
        if (!templateId && !plan && guided) {
          const free = createSession({ id: 'free-workout', name: 'Свободная тренировка', category: 'upper',
            notes: '', warmupSeconds: 0, transitionSeconds: 0, items: [] }, [], await this.db.cycles.toArray(), now, newRecordId, [], true, assigned)
          const session = options.requestId ? { ...free, id: options.requestId } : free
          await this.db.sessions.add(parseWorkoutSession(session))
          return session
        }
        if (!template) throw new WorkoutRepositoryError('Шаблон уже удалён.')
        const resolved = await this.resolvePlan(template, now, guided, assigned, plan, false, undefined, guided)
        const session = options.requestId ? { ...resolved, id: options.requestId } : resolved
        await this.db.sessions.add(parseWorkoutSession(session))
        if (plan) {
          const moved = assigned !== undefined && assigned !== plan.date
          await this.db.planned.put({ ...plan, ...(moved ? { date: assigned, manual: true } : {}), status: 'active', sessionId: session.id })
          const cycle = moved && options.shiftFuture && plan.cycleId ? await this.db.cycles.get(plan.cycleId) : undefined
          if (cycle && assigned) await this.shiftFuturePlans(cycle, plan, assigned)
        }
        return session
      }),
    )
  }

  private async storeSessionStarterWeights(before: WorkoutSession, after: WorkoutSession) {
    const assigned = new Map(after.exercises.flatMap(exercise => {
      const prior = before.exercises.find(row => row.id === exercise.id)
      return prior?.starterPositionId && !exercise.starterPositionId && 'baseWeight' in exercise.base
        ? [[prior.starterPositionId, { exerciseId: exercise.exerciseId, weight: exercise.base.baseWeight }] as const] : []
    }))
    if (!assigned.size) return
    const template = await this.db.templates.get(after.templateId)
    if (!template?.pendingWeights?.length) return
    const items = [...template.items]
    let remaining = 0
    const pendingWeights = [...template.pendingWeights].sort((a, b) => a.order - b.order).filter(row => {
      const match = assigned.get(row.id)
      if (match?.exerciseId !== row.exerciseId) { remaining++; return true }
      const { order, prescription, ...position } = row
      items.splice(order - remaining, 0, { ...position, prescription: parsePrescription({ ...prescription, baseWeight: match.weight }) })
      return false
    })
    await this.persistTemplate(parseWorkoutDraft({ ...template, items, pendingWeights }), template)
  }

  saveSession(input: WorkoutSession, expectedRevision: number, inheritance: MemoryChoice[] = [], assistant = false): Promise<WorkoutSession> {
    return this.run('Не удалось сохранить тренировку.', () =>
      this.db.transaction('rw', [this.db.planned, this.db.cycles, this.db.nextGoals, ...this.memory.tables], async () => {
        const saved = await this.db.sessions.get(input.id)
        if (!saved) throw new WorkoutRepositoryError('Тренировка уже удалена.')
        if (saved.revision !== expectedRevision) {
          throw new WorkoutRepositoryError('Тренировка изменена в другом окне. Откройте сохранённую версию заново.')
        }
        if (saved.endedAt !== null && input.endedAt !== saved.endedAt) {
          throw new WorkoutRepositoryError('Завершённую тренировку нельзя запустить повторно.')
        }
        const linked = await this.db.planned.get({ sessionId: input.id })
        const moved = workoutDate(input) !== workoutDate(saved)
        if (moved && (saved.endedAt === null || !isDate(input.date) || input.date > todayDate())) {
          throw new WorkoutRepositoryError('Укажите сегодняшнюю или прошедшую дату завершённой тренировки.')
        }
        const week = moved ? weekAtDate(await this.db.cycles.toArray(), workoutDate(input)) : input.week
        // A tab opened before the repair can still hold the same revision without the recovered links.
        const origins = new Map(saved.exercises.filter(exercise => exercise.origin?.programBasis !== undefined)
          .map(exercise => [exercise.id, exercise]))
        const exercises = input.exercises.map(exercise => {
          const previous = origins.get(exercise.id)
          return !exercise.origin && previous?.exerciseId === exercise.exerciseId && previous.origin
            ? { ...exercise, origin: previous.origin } : exercise
        })
        const session = parseWorkoutSession({ ...input, week, exercises, revision: expectedRevision + 1 })
        if (linked && saved.endedAt === null && session.endedAt !== null) {
          await this.db.planned.put({ ...linked, status: 'completed' })
        }
        for (const { request, candidate } of await this.memory.verify(inheritance)) {
          const exercise = session.exercises.find(item => item.id === request.key && item.exerciseId === request.exerciseId)
          const plannedReps = exercise?.sets.filter(set => set.kind === 'work').map(set => set.target.goalReps)
          if (saved.endedAt !== null || session.endedAt !== null || !exercise || exercise.role !== request.role || exercise.origin ||
            saved.exercises.some(item => item.id === exercise.id) || request.destinationId !== session.id ||
            request.templateId !== session.templateId || request.cycleId !== session.week?.cycleId ||
            request.date !== workoutDate(session) || JSON.stringify(exercise.base) !== JSON.stringify(parsePrescription(candidate.plan)) ||
            (candidate.reps && !plannedReps?.every((rep, index) => rep === candidate.reps?.[index]))) {
            throw new WorkoutRepositoryError('Назначение MEMORY изменилось.')
          }
          await this.memory.record({ id: session.templateId, name: session.name }, request, candidate, 'session', session.id, exercise.id)
        }
        await this.storeSessionStarterWeights(saved, session)
        await this.db.sessions.put(session)
        if (saved.endedAt === null && session.endedAt !== null) {
          // A newer decision may have replaced this goal while the workout was in progress.
          for (const exercise of session.exercises) {
            if (!exercise.nextGoalToken || !exercise.sets.some(set => set.kind === 'work' && set.status === 'done')) continue
            const used = await this.db.nextGoals.get({ token: exercise.nextGoalToken })
            if (used?.exerciseId === exercise.exerciseId && used.sourceSessionId !== session.id) await this.db.nextGoals.delete(used.id)
          }
        }
        await this.progression.sessionSaved(saved, session, assistant ? 'manual' : 'legacy')
        return session
      }),
    )
  }

  linkCompletedSession(sessionId: string, planId: string) {
    return this.run('Не удалось связать тренировку с планом.', () =>
      this.db.transaction('rw', [this.db.sessions, this.db.planned], async () => {
        const [session, plan, linked] = await Promise.all([
          this.db.sessions.get(sessionId), this.db.planned.get(planId), this.db.planned.get({ sessionId }),
        ])
        if (linked?.id === planId && linked.status === 'completed') return
        if (!session || session.endedAt === null || linked || !plan || plan.hidden || plan.status !== 'planned' ||
          plan.templateId !== session.templateId || plan.date !== workoutDate(session)) {
          throw new WorkoutRepositoryError('Подходящее занятие в расписании изменилось. Обновите список.')
        }
        await this.db.planned.put({ ...plan, status: 'completed', sessionId })
      }),
    )
  }

  deleteSession(id: string, expectedRevision: number): Promise<void> {
    return this.run('Не удалось удалить тренировку.', () =>
      this.db.transaction('rw', [this.db.sessions, this.db.planned, this.db.progressionRecords], async () => {
        const saved = await this.db.sessions.get(id)
        if (!saved) return
        if (saved.revision !== expectedRevision) throw new WorkoutRepositoryError('Тренировка изменена в другом окне.')
        const linked = await this.db.planned.get({ sessionId: id })
        if (linked) {
          const { sessionId: _session, ...plan } = linked
          await this.db.planned.put({ ...plan, status: 'cancelled', manual: true })
        }
        await this.progression.sessionDeleted(id)
        await this.db.sessions.delete(id)
      }),
    )
  }

  carrySessionGoals(sessionId: string, revision: number, ids: string[], scope: 'next' | 'program' | 'cancel-next') {
    return this.run('Не удалось перенести изменения.', () => this.db.transaction('rw',
      [this.db.sessions, this.db.planned, this.db.templates, this.db.exercises, ...this.progression.tables], async () => {
        const session = await this.db.sessions.get(sessionId)
        if (!session || session.endedAt === null || session.revision !== revision) throw new WorkoutRepositoryError('Результат изменился. Открой итоги заново.')
        const plans = await this.db.planned.where('templateId').equals(session.templateId).toArray()
        if (scope === 'cancel-next') {
          for (const plan of plans.filter(entry => entry.status === 'planned')) {
            const prescriptions = plan.overrides?.prescriptions?.filter(entry => entry.oracle?.sessionId !== sessionId)
            if (plan.trialWeights?.sourceId !== sessionId && prescriptions?.length === plan.overrides?.prescriptions?.length) continue
            const { trialWeights, ...rest } = plan
            await this.db.planned.put(parsePlanned({ ...rest,
              ...(trialWeights?.sourceId !== sessionId ? { trialWeights } : {}),
              overrides: { ...plan.overrides, prescriptions },
            }))
          }
          return
        }
        const entries = (await this.progression.forSession(session)).filter(entry =>
          entry.record && entry.available && entry.record.status === 'pending' && ids.includes(entry.record.positionId) &&
          ['increase', 'reps', 'manual'].includes(entry.recommendation.kind))
        if (!entries.length || entries.length !== new Set(ids).size) throw new WorkoutRepositoryError('Цели изменились. Проверь актуальные рекомендации.')
        if (scope === 'program') {
          await this.progression.decide(entries.map(entry => ({ id: entry.record!.id, action: 'accept',
            ...(entry.decisionToken ? { expected: entry.decisionToken } : {}) })))
          return
        }
        const template = await this.db.templates.get(session.templateId)
        const earliest = todayDate() > workoutDate(session) ? todayDate() : workoutDate(session)
        const upcoming = plans.filter(plan => !plan.hidden && plan.status === 'planned' && plan.date >= earliest)
          .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0]
        if (!template || !upcoming) throw new WorkoutRepositoryError('Сначала запланируй ближайшее занятие с этой программой.')
        const prescriptions = [...upcoming.overrides?.prescriptions ?? []]
        for (const entry of entries) {
          const row = entry.record!
          const item = template.items.find(item => item.id === row.positionId)
          if (!item || upcoming.positions && !upcoming.positions.includes(item.id)) {
            throw new WorkoutRepositoryError('В ближайшем занятии нет одной из выбранных позиций.')
          }
          const key = plannedPositionKey(item.id)
          const existing = prescriptions.findIndex(entry => entry.key === key)
          if (existing >= 0 && prescriptions[existing]?.oracle?.sessionId !== sessionId ||
            upcoming.trialWeights?.positions.some(entry => entry.id === item.id)) {
            throw new WorkoutRepositoryError('У ближайшего занятия уже закреплены свои параметры.')
          }
          const state = await this.db.progressionStates.get(progressionKey(template.id, item.id))
          const source = session.exercises.find(exercise => exercise.id === entry.exerciseId)
          const { plan: value, reps } = applySessionGoal(item.prescription, entry.recommendation.proposed, state?.policy ?? defaultPolicy, source)
          const override = { key, exerciseId: item.exerciseId, value, ...(reps ? { reps } : {}),
            oracle: { sessionId, revision, basis: progressionBasis(item.prescription) } }
          if (existing < 0) prescriptions.push(override)
          else prescriptions[existing] = override
        }
        await this.db.planned.put(parsePlanned({ ...upcoming, overrides: { ...upcoming.overrides, prescriptions } }))
      }))
  }

  private async exerciseTransferOptions(session: WorkoutSession, exerciseId: string) {
    const trainingDay = workoutDate(session)
    const today = todayDate()
    const earliest = trainingDay > today ? trainingDay : today
    const [plans, templates] = await Promise.all([
      this.db.planned.filter((entry) => !entry.hidden && entry.status === 'planned' && entry.date >= earliest).toArray(),
      this.db.templates.toArray(),
    ])
    const byId = new Map(templates.map((template) => [template.id, template]))
    const next = nextPlanned(plans, undefined, dayString(dayNumber(earliest) - 1))
    const target = next && byId.get(next.templateId)
    const composition = target ? plannedComposition(target, next) : []
    const available = target && canRun(target) && !target.pendingWeights?.length && composition.length < 100 &&
      !composition.some((row) => row.exerciseId === exerciseId)
    return {
      next: next && available ? { id: next.id, date: next.date, name: target.name } : undefined,
      programs: templates.filter((template) => template.items.length + (template.pendingWeights?.length ?? 0) < 100 &&
        ![...template.items, ...(template.pendingWeights ?? [])].some((item) => item.exerciseId === exerciseId))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')).map(({ id, name }) => ({ id, name })),
    }
  }

  getExerciseTransferOptions(session: WorkoutSession, exerciseId: string) {
    return this.run('Не удалось загрузить варианты переноса цели.', () =>
      this.db.transaction('r', [this.db.planned, this.db.templates], () => this.exerciseTransferOptions(session, exerciseId)))
  }

  transferExerciseGoal(sessionId: string, revision: number, entryId: string, scope: 'next' | 'program', destinationId: string) {
    return this.run('Не удалось перенести цель упражнения.', () =>
      this.db.transaction('rw', [this.db.nextGoals, this.db.sessions, this.db.planned, this.db.templates, this.db.exercises, ...this.progression.tables], async () => {
        if (await this.db.sessions.get({ activeKey: 'current' })) {
          throw new WorkoutRepositoryError('Завершите текущую тренировку, чтобы запланировать следующую.')
        }
        const session = await this.db.sessions.get(sessionId)
        const exercise = session?.exercises.find(({ id }) => id === entryId)
        if (!session || session.endedAt === null || session.revision !== revision || !exercise || exercise.origin) {
          throw new WorkoutRepositoryError('Результат изменился. Откройте итоги заново.')
        }
        const forecast = forecastProgression(session, exercise)
        const confirmed = await this.db.nextGoals.get(sourceKey(session, exercise))
        if (!confirmed && forecast.status !== 'final') throw new WorkoutRepositoryError('Для переноса нужна подтверждённая цель ORACLE.')
        const stored = await this.db.exercises.get(exercise.exerciseId)
        const source = stored ?? plannedCatalogExercise(exercise.exerciseId, exercise.base)
        if (!source || source.archived || source.equipment !== exercise.equipment || source.prescription.kind !== exercise.base.kind ||
          ('baseWeight' in exercise.base && (!('baseWeight' in source.prescription) ||
            source.prescription.unit !== exercise.base.unit || source.prescription.weightBasis !== exercise.base.weightBasis))) {
          throw new WorkoutRepositoryError('Проверьте доступность и тип упражнения в библиотеке.')
        }
        const options = await this.exerciseTransferOptions(session, exercise.exerciseId)
        const upcoming = scope === 'next' && options.next?.id === destinationId ? await this.db.planned.get(destinationId) : undefined
        const template = await this.db.templates.get(upcoming?.templateId ?? destinationId)
        if (!template || (scope === 'next' ? !upcoming : !options.programs.some(({ id }) => id === template.id))) {
          throw new WorkoutRepositoryError('Назначение изменилось или уже включает это упражнение.')
        }
        const { proposed } = forecast.recommendation
        const { plan, reps } = confirmed ? { plan: confirmed.plan, reps: undefined } : applyLoad({ ...exercise.base, restSeconds: exercise.adjusted.restSeconds,
          workSets: proposed.workGoals?.length ?? proposed.reps?.length ?? exercise.base.workSets }, proposed, defaultPolicy)
        const item = { id: upcoming ? exercise.id : newRecordId(), exerciseId: source.id, prescription: parsePrescription(plan) }
        if (!stored) await this.db.exercises.add(source)
        if (upcoming) {
          const entry = { key: plannedExtraKey(source.id), exerciseId: source.id, value: item.prescription, ...(reps ? { reps } : {}),
            ...(confirmed ? { fixedTarget: true as const } : { oracle: { sessionId, revision, basis: progressionBasis(source.prescription) } }) }
          await this.db.planned.put(parsePlanned({ ...upcoming, manual: true, extras: [...(upcoming.extras ?? []), source.id],
            overrides: { ...upcoming.overrides, prescriptions: [...(upcoming.overrides?.prescriptions ?? []), entry] } }))
        } else {
          await this.persistTemplate(parseWorkoutDraft({ ...template, items: [...template.items, item] }), template)
          // Keep the one-off setup of existing sessions that already include this exercise.
          const plans = await this.db.planned.where('templateId').equals(template.id).toArray()
          const extraKey = plannedExtraKey(source.id)
          const positionKey = plannedPositionKey(item.id)
          for (const plan of plans.filter((row) => row.status === 'planned' && !row.positions && row.extras?.includes(source.id))) {
            const overrides = plan.overrides
            const prescriptions = overrides?.prescriptions ?? []
            const existing = prescriptions.find((row) => row.key === extraKey)
            await this.db.planned.put(parsePlanned({ ...plan, extras: plan.extras?.filter((id) => id !== source.id), overrides: {
              ...overrides, order: plannedComposition(template, plan).map(({ key }) => key === extraKey ? positionKey : key),
              prescriptions: [...prescriptions.filter((row) => row.key !== extraKey),
                { exerciseId: source.id, value: source.prescription, ...existing, key: positionKey }],
            } }))
          }
        }
        if (confirmed) await this.db.nextGoals.delete(confirmed.id)
        await this.progression.recordExerciseTransfer(session, exercise, template, item, reps, scope, destinationId)
      }))
  }

  async getLastExerciseGoal(exercise: Exercise) {
    const [entry] = await this.getExerciseMemory([{ key: exercise.id, exerciseId: exercise.id, prescription: exercise.prescription }])
    const candidates = entry?.view.candidates
    return candidates?.length === 1 ? candidates[0] : undefined
  }

  getProgression(session: WorkoutSession) {
    return this.run('Не удалось загрузить рекомендации.', () =>
      this.db.transaction('r', [this.db.sessions, this.db.planned, this.db.templates, this.db.exercises, this.db.cycles, this.db.nextGoals, ...this.progression.tables], async () => {
        const goals = await this.db.nextGoals.toArray()
        const entries = (await this.progression.forSession(session))
          .map((entry) => {
            const item = session.exercises.find(exercise => exercise.id === entry.exerciseId)!
            const saved = goals.find(goal => goal.id === sourceKey(session, item))
            const confirmed = saved && loadFromWorkGoals(saved.plan, saved.plan.workGoals!)
            return { ...entry, confirmed, transferable: entry.transferable || !!saved && !item.origin, planned: undefined as PlannedProgressionGoal | undefined }
          })
        const template = await this.db.templates.get(session.templateId)
        if (!template || template.pendingWeights?.length) return entries
        const date = todayDate()
        const plans = (await this.db.planned.where('templateId').equals(template.id).toArray())
          .filter((plan) => !plan.hidden && plan.status === 'planned' && plan.date >= date)
          .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))

        return Promise.all(entries.map(async (entry) => {
          const positionId = entry.record?.positionId
          const item = template.items.find(({ id, exerciseId }) => id === positionId && exerciseId === entry.record?.exerciseId)
          if (!item) return entry
          const plan = plans.find((row) => !row.positions || row.positions.includes(item.id))
          if (!plan) return entry
          const current = await this.resolvePlan(template, Date.now(), true, plan.date, plan, true, { positionId: item.id })
          const suggested = entry.available && entry.record?.status === 'pending' &&
            (entry.recommendation.kind === 'reps' || entry.recommendation.kind === 'increase' || entry.recommendation.kind === 'manual')
          const exercise = current.exercises[0]
          const manual = plan.overrides?.prescriptions?.some(({ key, exerciseId, value }) =>
            key === plannedPositionKey(item.id) && exerciseId === item.exerciseId && value.kind === item.prescription.kind)
          let preview = current
          let projected = false
          if (suggested && !entry.confirmed && !manual && exercise?.origin) {
            const policy = exercise.origin.policy
            const source = session.exercises.find(row => row.id === entry.exerciseId)
            let load: ReturnType<typeof applyLoad> | undefined
            try { load = applySessionGoal(item.prescription, entry.recommendation.proposed, policy, source) }
            catch { /* The next plan can have limits that exclude this recommendation. */ }
            if (load) {
              const { plan: prescription, reps } = load
              preview = await this.resolvePlan({ ...template,
              items: template.items.map((row) => row.id === item.id ? { ...row, prescription } : row),
            }, Date.now(), true, plan.date, plan, true, { positionId: item.id, state: {
              id: progressionKey(template.id, item.id), templateId: template.id, positionId: item.id,
              exerciseId: item.exerciseId, policy, basis: progressionBasis(prescription), generation: 'preview',
              ...(reps ? { reps } : {}),
            } })
              projected = true
            }
          }
          const target = preview.exercises[0]
          if (!target || target.exerciseId !== item.exerciseId) return entry
          return { ...entry, planned: { ...plannedExerciseGoal(target), date: plan.date, projected: !!projected,
            manual: !!manual || !!target.nextGoalToken || target.workingWeight !== undefined, week: preview.week?.type } }
        }))
      }))
  }

  getPositionProgression(templateId: string, positionId: string) {
    return this.run('Не удалось загрузить состояние позиции.', () => this.progression.forPosition(templateId, positionId))
  }

  decideProgression(decisions: ProgressionDecision[]) {
    return this.run('Не удалось сохранить решение по прогрессии.', () =>
      this.db.transaction('rw', [this.db.templates, this.db.exercises, this.db.sessions, ...this.progression.tables],
        () => this.progression.decide(decisions)),
    )
  }

  undoAutomaticProgression(id: string) {
    return this.run('Не удалось отменить изменение.', () =>
      this.db.transaction('rw', [this.db.templates, this.db.exercises, ...this.progression.tables],
        () => this.progression.undoAutomatic(id)),
    )
  }

  reviewProgression(id: string) {
    return this.run('Не удалось пересмотреть рекомендацию.', () =>
      this.db.transaction('rw', [this.db.templates, this.db.sessions, ...this.progression.tables],
        () => this.progression.review(id)),
    )
  }

  updatePositionProgression(
    templateId: string, positionId: string, basis: string, generation: string | undefined, policy: ProgressionPolicy,
    load?: ProgressionLoad, reset = false,
  ) {
    return this.run('Не удалось сохранить состояние прогрессии.', () =>
      this.db.transaction('rw', [this.db.templates, this.db.exercises, ...this.progression.tables],
        () => this.progression.updatePosition(templateId, positionId, basis, generation, policy, load, reset)),
    )
  }

  getProgressionHistory() {
    return this.run('Не удалось загрузить историю прогрессии.', () => this.progression.history())
  }

  deleteProgressionChange(id: string) {
    return this.run('Не удалось удалить запись истории.', () => this.progression.deleteHistory(id))
  }

  exportBackup(includePeriods = false): Promise<AtlasBackup> {
    return this.run('Не удалось экспортировать данные.', () =>
      this.db.transaction('r', this.dataTables, async () => { const backup = createBackup(await this.readData()); return includePeriods ? backup : withoutPeriods(backup) }),
    )
  }

  getLastExport() {
    return this.run('Не удалось прочитать дату экспорта.', async () => {
      const entry = await this.db.settings.get('last-export')
      return entry?.key === 'last-export' ? entry.value : undefined
    })
  }

  recordBackupExport(date: string) {
    return this.run('Не удалось сохранить дату экспорта.', () => this.db.settings.put({ key: 'last-export', value: date }))
  }

  getRecoveryBackup(includePeriods = false): Promise<AtlasBackup | undefined> {
    return this.run('Не удалось прочитать копию перед импортом.', async () => {
      const recovery = await this.db.recovery.get(recoveryKey)
      return recovery ? validateBackup(includePeriods ? recovery.backup : withoutPeriods(recovery.backup)) : undefined
    })
  }

  async importBackup(input: unknown): Promise<void> {
    const backup = validateBackup(input)
    return this.run('Не удалось импортировать данные. Замена записей не выполнена.', () =>
      this.db.transaction('rw', [...this.dataTables, this.db.recovery], async () => {
        const lastExport = await this.db.settings.get('last-export')
        const previous = createBackup(await this.readData())
        await this.db.recovery.put({ key: recoveryKey, backup: previous })
        await Promise.all(this.dataTables.map((table) => table.clear()))
        if (backup.data.wellness) await this.db.wellness.put({ ...backup.data.wellness, key: 'wellness' })
        if (backup.data.periods?.length) await this.db.periods.bulkAdd(backup.data.periods)
        if (backup.data.waterLog?.length) await this.db.waterLog.bulkAdd(backup.data.waterLog)
        if (backup.data.caloriesLog?.length) await this.db.caloriesLog.bulkAdd(backup.data.caloriesLog)
        const { theme, cardLayouts } = backup.data.settings
        if (cardLayouts) await this.db.settings.add({ key: 'card-layouts', value: cardLayouts })
        if (theme !== undefined) await this.db.settings.add({ key: 'theme', value: theme })
        if (lastExport) await this.db.settings.add(lastExport)
        if (backup.data.onboarding) await this.db.settings.add({ key: 'onboarding', value: backup.data.onboarding })
        if (backup.data.libraryPreferences) await this.db.libraryPreferences.add({ key: 'library', ...backup.data.libraryPreferences })
        if (backup.data.measurements?.length) await this.db.measurements.bulkAdd(backup.data.measurements)
        if (backup.data.measurementMetrics?.length) await this.db.measurementMetrics.bulkAdd(backup.data.measurementMetrics)
        if (backup.data.nutritionAdjustments?.length) await this.db.nutritionAdjustments.bulkAdd(backup.data.nutritionAdjustments)
        if (backup.data.nutrition) await this.db.nutrition.add({ key: 'nutrition', value: backup.data.nutrition })
        if (backup.data.profile) await this.db.profiles.add({ ...backup.data.profile, id: 'athlete' })
        if (backup.data.cycles?.length) await this.db.cycles.bulkAdd(backup.data.cycles.map(parseCycle))
        if (backup.data.exercises?.length) await this.db.exercises.bulkAdd(backup.data.exercises)
        if (backup.data.templates?.length) await this.db.templates.bulkAdd(backup.data.templates)
        if (backup.data.planned?.length) await this.db.planned.bulkAdd(backup.data.planned)
        if (backup.data.sessions?.length) await this.db.sessions.bulkAdd(backup.data.sessions)
        if (backup.data.nextGoals?.length) await this.db.nextGoals.bulkAdd(backup.data.nextGoals)
        if (backup.data.progressionStates?.length) await this.db.progressionStates.bulkAdd(backup.data.progressionStates)
        if (backup.data.progressionRecords?.length) await this.db.progressionRecords.bulkAdd(backup.data.progressionRecords)
        if (backup.data.progressionHistory?.length) await this.db.progressionHistory.bulkAdd(backup.data.progressionHistory)
      }),
    )
  }

  clearUserData(): Promise<void> {
    return this.run('Не удалось удалить локальные данные.', () =>
      this.db.transaction('rw', [...this.dataTables, this.db.recovery], async () => {
        await Promise.all(this.dataTables.map((table) => table.clear()))
        await this.db.recovery.clear()
      }),
    )
  }
}

export const atlasRepository = new AtlasRepository(new AtlasDatabase(), () => window.localStorage)
