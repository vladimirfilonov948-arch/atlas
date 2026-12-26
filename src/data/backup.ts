import { parseNextGoal } from '../domain/nextGoals'
import { parseCardLayouts } from '../domain/cardLayouts'
import { parseCalories, parsePeriod, parseWater, parseWellness, publicWellness } from '../domain/wellness'
import { parseOnboarding } from '../domain/starterPrograms'
import { catalogById } from '../domain/exerciseCatalog'
import { parseLibraryPreferences } from '../domain/libraryPreferences'
import { defaultMetrics, parseMeasurement, parseMeasurementMetric } from '../domain/measurements'
import { parseAdjustment } from '../domain/adaptation'
import { parseNutritionSettings } from '../domain/nutrition'
import { parsePlanned } from '../domain/schedule'
import { applyLoad, baseLoad, progressionBasis } from '../domain/progression'
import { parseProgressionChange, parseProgressionRecord, parseProgressionState } from '../domain/progressionValidation'
import { parseWorkoutSession, restoreSessionMuscles } from '../domain/sessionValidation'
import { parseExercise, parseWorkoutTemplate } from '../domain/workouts'
import { cycleWeeks, parseCycle, parseProfile } from '../domain/training'
import type { TrainingCycle, TrainingWeek } from '../domain/training'
import { AtlasDataError, isTheme } from './model'
import type { AtlasData } from './model'

export const maxBackupBytes = 16 * 1024 * 1024

const backupFormat = 'atlas-backup'
type BackupCycle = TrainingCycle & { weeks: TrainingWeek[] }

export interface AtlasBackup {
  format: typeof backupFormat
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17
  exportedAt: string
  data: Omit<AtlasData, 'cycles'> & { cycles?: BackupCycle[] }
}

function hasStageReference(stages: import('../domain/workoutStages').WorkoutStages | undefined) {
  return !!(stages?.cardio?.reference || stages?.warmup.some((row) => row.reference) || stages?.cooldown?.some((row) => row.reference))
}

function hasWorkGoals(data: AtlasData) {
  return data.exercises?.some(row => row.prescription.workGoals) ||
    data.templates?.some(row => row.items.some(item => item.prescription.workGoals)) ||
    data.sessions?.some(row => row.exercises.some(item => item.base.workGoals || item.adjusted.workGoals)) ||
    data.planned?.some(row => row.overrides?.prescriptions?.some(item => item.value.workGoals)) ||
    data.progressionRecords?.some(row => row.recommendation.current.workGoals || row.recommendation.proposed.workGoals || row.applied?.workGoals) ||
    data.progressionHistory?.some(row => row.before.workGoals || row.after.workGoals)
}

export function createBackup(data: AtlasData): AtlasBackup {
  const { cycles, exercises, templates, sessions, progressionStates, progressionRecords, progressionHistory, planned, measurements, measurementMetrics, nutritionAdjustments, ...rest } = data
  const saved = cycles?.map((cycle) => ({ ...cycle, weeks: cycleWeeks(cycle) }))
  const hasProgression = progressionStates?.length || progressionRecords?.length || progressionHistory?.length ||
    sessions?.some((session) => session.exercises.some((exercise) => exercise.origin))
  const defaultAddedPanels = ['intake', 'water', 'nextGoals', 'recovery']
  // The default starter card is restored by parsing preferences, including older backups.
  const savedPanels = rest.libraryPreferences?.panels ?? []
  const lastPanel = savedPanels.at(-1)
  const panels = lastPanel?.id === 'starter' && lastPanel.visible ? savedPanels.slice(0, -1) : savedPanels
  const newOrder = panels.filter(({ id }) => defaultAddedPanels.includes(id))
  const usesNewPanels = newOrder.some(({ id, visible }, index) => visible || id !== defaultAddedPanels[index] ||
    panels[panels.length - newOrder.length + index]?.id !== id)
  const library = rest.libraryPreferences
    ? { libraryPreferences: { ...rest.libraryPreferences, panels: usesNewPanels ? panels : panels.filter(({ id }) => !defaultAddedPanels.includes(id)) } }
    : {}
  const answers = rest.onboarding?.answers
  return {
    format: backupFormat,
    version: data.nextGoals?.length || sessions?.some(s => s.exercises.some(e => e.nextGoalToken)) ? 17 : hasWorkGoals(data) ? 16 : planned?.some((row) => row.overrides) ? 15 : data.settings.cardLayouts ? 14 : saved?.some(c => c.weekMode === 'start') || rest.caloriesLog?.some(e => e.kcal === undefined || e.protein !== undefined || e.fat !== undefined || e.carbs !== undefined)
      || exercises?.some(e => 'method' in e.prescription || 'tempo' in e.prescription)
      || templates?.some(t => t.defaultMethod || t.pendingWeights?.some(i => i.prescription.method || i.prescription.tempo) || t.items.some(i => 'method' in i.prescription || 'tempo' in i.prescription))
      || sessions?.some(s => s.exercises.some(e => e.beforeGentle || 'method' in e.base || 'tempo' in e.base)) ? 13 : usesNewPanels || answers?.secondaryGoal || answers?.scheduleMode || answers?.energyDirection ||
      (answers?.priorities.length ?? 0) > 2 || planned?.some((row) => row.trialWeights) || rest.wellness || rest.periods?.length || rest.waterLog?.length || rest.caloriesLog?.length ||
      sessions?.some((session) => session.initialStages || session.plannedSeconds !== undefined || session.manualDurationSeconds !== undefined ||
        session.gentle || session.carryChanges === false || session.exercises.some((exercise) => exercise.workingWeight !== undefined ||
          exercise.sets.some((set) => set.draft.onlyThisSet))) ? 12 : rest.onboarding || rest.profile && (rest.profile.experience === undefined || !rest.profile.name) ||
      templates?.some((row) => row.pendingWeights?.length) ||
      saved?.some((row) => row.startWeight === undefined || row.targetWeight === undefined || row.activity === undefined ||
        row.baseline && (row.baseline.startWeight === undefined || row.baseline.targetWeight === undefined)) ? 11 : rest.libraryPreferences || templates?.some((template) => hasStageReference(template.stages)) ||
      sessions?.some((session) => hasStageReference(session.flow?.plan)) || exercises?.some((item) => item.equipment || item.aliases) || sessions?.some((session) => session.exercises.some((item) => !item.primaryMuscles.length)) ? 10 : measurements?.length || measurementMetrics?.length || nutritionAdjustments?.length || saved?.some((cycle) => cycle.baseline) ? 9 : rest.nutrition ? 8 : planned?.length || saved?.some((cycle) => cycle.schedule) || sessions?.some((session) => session.date || session.flow?.plan.cooldown?.length) || templates?.some((template) => template.stages?.cooldown?.length) ? 7 : sessions?.some((session) => session.flow) || templates?.some((template) => template.stages) ||
      progressionStates?.some((state) => state.policy.autoWeight !== undefined) || progressionRecords?.some((row) => row.auto) ? 6 : hasProgression ? 5 : sessions?.length ? 4 : exercises?.length || templates?.length ? 3 : rest.profile || saved?.length ? 2 : 1,
    exportedAt: new Date().toISOString(),
    data: {
      ...rest, ...library, ...(measurements?.length ? { measurements } : {}), ...(measurementMetrics?.length ? { measurementMetrics } : {}),
      ...(nutritionAdjustments?.length ? { nutritionAdjustments } : {}), ...(planned?.length ? { planned } : {}), ...(saved?.length ? { cycles: saved } : {}),
      ...(exercises?.length ? { exercises } : {}), ...(templates?.length ? { templates } : {}),
      ...(sessions?.length ? { sessions } : {}),
      ...(progressionStates?.length ? { progressionStates } : {}),
      ...(progressionRecords?.length ? { progressionRecords } : {}),
      ...(progressionHistory?.length ? { progressionHistory } : {}),
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidContent(): AtlasDataError {
  return new AtlasDataError('В резервной копии неверная структура данных.')
}

export function validateBackup(value: unknown): AtlasBackup {
  if (!isRecord(value) || value.format !== backupFormat) {
    throw new AtlasDataError('Этот файл не является резервной копией АТЛАСА.')
  }
  const { version } = value
  if (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5 && version !== 6 && version !== 7 && version !== 8 && version !== 9 && version !== 10 && version !== 11 && version !== 12 && version !== 13 && version !== 14 && version !== 15 && version !== 16 && version !== 17) {
    throw new AtlasDataError('Версия формата резервной копии не поддерживается.')
  }

  const { exportedAt, data } = value
  if (Object.keys(value).length !== 4 || typeof exportedAt !== 'string') throw invalidContent()
  const timestamp = new Date(exportedAt)
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== exportedAt) throw invalidContent()
  if (!isRecord(data) || !isRecord(data.settings)) throw invalidContent()
  const allowed = ['settings']
  if (version >= 17) allowed.push('nextGoals')
  if (version >= 2) allowed.push('profile', 'cycles')
  if (version >= 3) allowed.push('exercises', 'templates')
  if (version >= 4) allowed.push('sessions')
  if (version >= 5) allowed.push('progressionStates', 'progressionRecords', 'progressionHistory')
  if (version >= 7) allowed.push('planned')
  if (version >= 8) allowed.push('nutrition')
  if (version >= 10) allowed.push('libraryPreferences')
  if (version >= 11) allowed.push('onboarding')
  if (version >= 12) allowed.push('wellness', 'periods', 'waterLog', 'caloriesLog')
  if (version >= 9) allowed.push('measurements', 'measurementMetrics', 'nutritionAdjustments')
  if (Object.keys(data).some((key) => !allowed.includes(key))) throw invalidContent()
  if (Object.keys(data.settings).some((key) => key !== 'theme' && (key !== 'cardLayouts' || version < 14))) throw invalidContent()
  const settings: AtlasData['settings'] = {}
  if (Object.hasOwn(data.settings, 'theme')) {
    const { theme } = data.settings
    if (!isTheme(theme)) throw invalidContent()
    settings.theme = theme
  }
  if (Object.hasOwn(data.settings, 'cardLayouts')) {
    try { settings.cardLayouts = parseCardLayouts(data.settings.cardLayouts) }
    catch (cause) { throw new AtlasDataError('Некорректная компоновка в резервной копии.', { cause }) }
  }
  const validated: AtlasBackup['data'] = { settings }
  if (version >= 11 && Object.hasOwn(data, 'onboarding')) {
    try { validated.onboarding = parseOnboarding(data.onboarding) }
    catch (cause) { throw new AtlasDataError('Некорректная анкета в резервной копии.', { cause }) }
  }
  try {
    if (Object.hasOwn(data, 'wellness')) validated.wellness = parseWellness(data.wellness)
    if (Object.hasOwn(data, 'periods')) validated.periods = parseRows(data.periods, parsePeriod)
    if (Object.hasOwn(data, 'waterLog')) validated.waterLog = parseRows(data.waterLog, parseWater)
    if (Object.hasOwn(data, 'caloriesLog')) {
      if (!Array.isArray(data.caloriesLog)) throw invalidContent()
      const rows = Array.from(data.caloriesLog, parseCalories)
      if (new Set(rows.map(({ date }) => date)).size !== rows.length) throw invalidContent()
      validated.caloriesLog = rows
    }
    if (Object.hasOwn(data, 'profile')) validated.profile = parseProfile(data.profile)
    if (Object.hasOwn(data, 'cycles')) {
      if (!Array.isArray(data.cycles)) throw invalidContent()
      const ids = new Set<string>()
      validated.cycles = Array.from(data.cycles, (raw: unknown) => {
        if (!isRecord(raw) || !Array.isArray(raw.weeks)) throw invalidContent()
        const cycle = parseCycle(raw)
        if (version < 11 && (cycle.startWeight === undefined || cycle.targetWeight === undefined || cycle.activity === undefined ||
          cycle.baseline && (cycle.baseline.startWeight === undefined || cycle.baseline.targetWeight === undefined))) throw invalidContent()
        if (ids.has(cycle.id)) throw invalidContent()
        ids.add(cycle.id)
        const weeks = cycleWeeks(cycle)
        if (raw.weeks.length !== weeks.length) throw invalidContent()
        for (const [index, expected] of weeks.entries()) {
          const value: unknown = raw.weeks[index]
          if (!isRecord(value) || Object.keys(value).length !== Object.keys(expected).length ||
            Object.entries(expected).some(([key, field]) => value[key] !== field)) throw invalidContent()
        }
        return { ...cycle, weeks }
      })
    }
  } catch (cause) {
    throw new AtlasDataError('В резервной копии некорректный профиль, цикл или тренировочные недели.', { cause })
  }
  if (version >= 3) {
    try {
      if (Object.hasOwn(data, 'exercises')) validated.exercises = parseRows(data.exercises, parseExercise)
      if (Object.hasOwn(data, 'templates')) validated.templates = parseRows(data.templates, parseWorkoutTemplate)
      const ids = new Set(validated.exercises?.map((exercise) => exercise.id))
      if (validated.templates?.some((template) => template.pendingWeights?.some((item) => {
        if (version < 11) return true
        const catalog = catalogById.get(item.exerciseId)
        return !ids.has(item.exerciseId) && (catalog?.kind !== item.prescription.kind || catalog.stage !== 'strength')
      }))) throw invalidContent()
      if (validated.templates?.some((template) => template.items.some((item) => !ids.has(item.exerciseId)))) {
        throw new Error('Шаблон содержит ссылку на отсутствующее упражнение.')
      }
    } catch (cause) {
      throw new AtlasDataError('В резервной копии некорректные упражнения или шаблоны.', { cause })
    }
  }
  if (version >= 4 && Object.hasOwn(data, 'sessions')) {
    try {
      const exercises = new Map(validated.exercises?.map((exercise) => [exercise.id, exercise]))
      validated.sessions = parseRows(data.sessions, (row) =>
        parseWorkoutSession(version < 10 ? restoreSessionMuscles(row, exercises) : row))
      if (validated.sessions.filter((session) => session.activeKey).length > 1) {
        throw new Error('В копии несколько активных тренировок.')
      }
    } catch (cause) {
      throw new AtlasDataError('В резервной копии некорректные записи тренировок.', { cause })
    }
  }
  if (version >= 5) {
    try {
      if (Object.hasOwn(data, 'nextGoals')) validated.nextGoals = parseRows(data.nextGoals, parseNextGoal)
      if (Object.hasOwn(data, 'progressionStates')) validated.progressionStates = parseRows(data.progressionStates, parseProgressionState)
      if (Object.hasOwn(data, 'progressionRecords')) validated.progressionRecords = parseRows(data.progressionRecords, parseProgressionRecord)
      if (Object.hasOwn(data, 'progressionHistory')) validated.progressionHistory = parseRows(data.progressionHistory, parseProgressionChange)
      const templates = new Map(validated.templates?.map((template) => [template.id, template]))
      for (const state of validated.progressionStates ?? []) {
        const item = templates.get(state.templateId)?.items.find((entry) => entry.id === state.positionId)
        if (!item || item.exerciseId !== state.exerciseId || progressionBasis(item.prescription) !== state.basis) {
          throw new Error('Не найдена позиция сохранённого состояния прогрессии.')
        }
        const { plan, reps } = applyLoad(item.prescription, baseLoad(item.prescription, state.reps), state.policy)
        if (progressionBasis(plan) !== state.basis || (state.reps && !reps)) throw invalidContent()
      }
      const sessions = new Map(validated.sessions?.map((session) => [session.id, session]))
      for (const row of validated.progressionRecords ?? []) {
        const session = sessions.get(row.sourceId)
        if (row.sourceDeleted) {
          if (session || (row.status === 'pending')) throw invalidContent()
        } else if (!session || session.endedAt === null || session.templateId !== row.templateId ||
          (!row.needsReview && !session.exercises.some((exercise) =>
            exercise.id === row.sourceExerciseId && exercise.exerciseId === row.exerciseId && exercise.origin?.positionId === row.positionId))) {
          throw invalidContent()
        }
      }
    } catch (cause) {
      throw new AtlasDataError('В резервной копии некорректные данные прогрессии.', { cause })
    }
  }
  try {
    if (version >= 7 && Object.hasOwn(data, 'planned')) validated.planned = parseRows(data.planned, parsePlanned)
    const cycles = new Set(validated.cycles?.map(({ id }) => id))
    const templates = new Set(validated.templates?.map(({ id }) => id))
    const sessions = new Map(validated.sessions?.map((session) => [session.id, session]))
    const linked = new Set<string>()
    for (const row of validated.planned ?? []) {
      if (version < 15 && row.overrides) throw invalidContent()
      if (row.cycleId && !cycles.has(row.cycleId)) throw invalidContent()
      if (row.status === 'planned' && !templates.has(row.templateId)) throw invalidContent()
      if (!row.sessionId) continue
      const session = sessions.get(row.sessionId)
      if (!session || linked.has(row.sessionId) || session.templateId !== row.templateId ||
        (session.endedAt === null) !== (row.status === 'active')) throw invalidContent()
      linked.add(row.sessionId)
    }
    if (validated.cycles?.some((cycle) => cycle.schedule?.templates.some((id) => !templates.has(id)))) throw invalidContent()
  } catch (cause) {
    throw new AtlasDataError('В резервной копии некорректное расписание.', { cause })
  }
  if (version >= 8 && Object.hasOwn(data, 'nutrition')) {
    try { validated.nutrition = parseNutritionSettings(data.nutrition) }
    catch (cause) { throw new AtlasDataError('В резервной копии некорректные настройки питания.', { cause }) }
  }
  if (version >= 9) {
    try {
      if (Object.hasOwn(data, 'measurementMetrics')) validated.measurementMetrics = parseRows(data.measurementMetrics, parseMeasurementMetric)
      if (Object.hasOwn(data, 'measurements')) validated.measurements = parseRows(data.measurements, parseMeasurement)
      const metrics = new Set(['weight', ...[...defaultMetrics, ...(validated.measurementMetrics ?? [])].map((row) => row.id)])
      if (validated.measurements?.some((row) => !metrics.has(row.metric))) throw invalidContent()
      if (Object.hasOwn(data, 'nutritionAdjustments')) validated.nutritionAdjustments = parseRows(data.nutritionAdjustments, parseAdjustment)
    } catch (cause) { throw new AtlasDataError('В копии некорректные замеры или корректировки питания.', { cause }) }
  }
  if (version >= 10 && Object.hasOwn(data, 'libraryPreferences')) {
    try { validated.libraryPreferences = parseLibraryPreferences(data.libraryPreferences) }
    catch (cause) { throw new AtlasDataError('В копии некорректные сценарии или настройки главного экрана.', { cause }) }
  }
  if (version < 16 && hasWorkGoals(validated)) throw invalidContent()
  return { format: backupFormat, version, exportedAt, data: validated }
}

function parseRows<T extends { id: string }>(value: unknown, parse: (value: unknown) => T): T[] {
  if (!Array.isArray(value)) throw invalidContent()
  const rows = Array.from(value, parse)
  if (new Set(rows.map((item) => item.id)).size !== rows.length) throw invalidContent()
  return rows
}

export function parseBackup(text: string): AtlasBackup {
  if (new TextEncoder().encode(text).byteLength > maxBackupBytes) {
    throw new AtlasDataError('Резервная копия превышает допустимый размер 16 МБ.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (cause) {
    throw new AtlasDataError('Не удалось разобрать JSON. Проверьте файл резервной копии.', { cause })
  }
  return validateBackup(parsed)
}

export function withoutPeriods(backup: AtlasBackup): AtlasBackup {
  const { periods, wellness, ...rest } = backup.data
  if (!periods && !wellness) return backup
  return { ...backup, data: { ...rest, ...(wellness ? { wellness: publicWellness(wellness) } : {}) } }
}
