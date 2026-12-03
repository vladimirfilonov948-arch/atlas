import type { ProgramGoal, TrainingRole } from './programPresets'
import { catalogById, stageReference } from './exerciseCatalog'
import type { CatalogExercise } from './exerciseCatalog'
import { calculateNutrition, defaultNutrition } from './nutrition'
import type { NutritionSettings } from './nutrition'
import { dayNumber, dayString } from './dates'
import { generateSchedule, parseSchedule } from './schedule'
import { activities, defaultFactors, parseCycle, parseProfile, sexes } from './training'
import type { AthleteProfile, CyclePlan } from './training'
import { equipmentNames, parseWorkoutDraft } from './workouts'
import type { Equipment, Muscle, WorkoutTemplate } from './workouts'
import { number, option, record, string } from './validation'

export const goals = {
  muscle: 'Набрать мышцы', strength: 'Стать сильнее', fat: 'Снизить жировую массу',
  recomp: 'Улучшить телосложение', form: 'Поддерживать форму', endurance: 'Развить выносливость',
} as const
export const experienceLevels = { new: 'Начинающий', regular: 'Продолжающий', advanced: 'Опытный' } as const
export const venues = { gym: 'Спортивный зал', home: 'Дома' } as const
export const accents = {
  chest: 'Грудь', back: 'Спина', shoulders: 'Плечи', arms: 'Руки', legs: 'Ноги', glutes: 'Ягодицы', core: 'Кор',
} as const
export type Accent = keyof typeof accents
const accentMuscles: Record<Accent, Muscle[]> = {
  chest: ['chest'], back: ['lats','upperBack','lowerBack'], shoulders: ['frontDelts','sideDelts','rearDelts'],
  arms: ['biceps','triceps','forearms'], legs: ['quads','hamstrings','calves'], glutes: ['glutes'], core: ['abs'],
}
export type ProgramId = 'atlant' | 'prometheus' | 'hercules' | 'achilles' | 'spartacus' | 'apollo'
export const energyDirections = { maintain: 'Поддержание', bulk: 'Постепенный набор', cut: 'Постепенное снижение' } as const
export interface StartAnswers {
  goal?: keyof typeof goals | undefined
  secondaryGoal?: keyof typeof goals | undefined
  energyDirection?: keyof typeof energyDirections
  scheduleMode?: 'automatic' | 'weekdays'
  name?: string
  age?: number
  sex?: keyof typeof sexes
  height?: number
  weight?: number
  targetWeight?: number
  activity?: keyof typeof activities
  experience?: keyof typeof experienceLevels
  years?: number
  venue: keyof typeof venues
  equipment: Equipment[]
  frequency: number
  minutes: number
  weekdays: number[]
  priorities: Accent[]
  split: boolean
  basicSkill: boolean
  limited: boolean
  weeks: number
}
const programIds = { atlant: true, prometheus: true, hercules: true, achilles: true, spartacus: true, apollo: true }
export interface Onboarding { step: number; answers: StartAnswers; program?: ProgramId; dismissed?: boolean }
export const gymKit: Equipment[] = ['barbell', 'dumbbells', 'machine', 'cable', 'bar']
export const defaultAnswers: StartAnswers = {
  venue: 'gym', equipment: gymKit, frequency: 3, minutes: 45, weekdays: [],
  priorities: [], split: false, basicSkill: false, limited: false, weeks: 8,
}
export function parseOnboarding(value: unknown): Onboarding {
  const input = record(value)
  const raw = record(input.answers)
  const scalar = <K extends keyof StartAnswers>(key: K, min: number, max: number, int = false) =>
    raw[key] === undefined ? {} : { [key]: number(raw[key], key, min, max, int) }
  function list<T>(key: string, limit: number, parse: (item: unknown) => T) {
    const values = raw[key]
    if (!Array.isArray(values) || values.length > limit) throw new Error('Некорректный выбор в анкете.')
    return [...new Set(values.map(parse))]
  }
  return { step: number(input.step, 'Шаг', 0, 4, true),
    ...(input.program === undefined ? {} : { program: option(input.program, programIds, 'Программа') }),
    ...(input.dismissed === true ? { dismissed: true } : {}), answers: {
    venue: option(raw.venue, venues, 'Условия'),
    equipment: list('equipment', Object.keys(equipmentNames).length, (value) => option(value, equipmentNames, 'Оборудование')),
    frequency: number(raw.frequency, 'Тренировок', 2, 6, true),
    minutes: number(raw.minutes, 'Время', 15, 120, true),
    weeks: number(raw.weeks, 'Недель', 2, 26, true),
    weekdays: list('weekdays', 7, (value) => number(value, 'День', 0, 6, true)),
    priorities: list('priorities', 3, (value) => option(value, accents, 'Акцент')),
    split: raw.split === true, basicSkill: raw.basicSkill === true, limited: raw.limited === true,
    ...(raw.secondaryGoal !== undefined && raw.goal !== undefined && raw.secondaryGoal !== raw.goal
      ? { secondaryGoal: option(raw.secondaryGoal, goals, 'Дополнительная цель') } : {}),
    ...(raw.energyDirection !== undefined ? { energyDirection: option(raw.energyDirection, energyDirections, 'Стратегия') } : {}),
    ...(raw.scheduleMode !== undefined ? { scheduleMode: option(raw.scheduleMode, { automatic: true, weekdays: true }, 'Расписание') } : {}),
    ...(raw.goal !== undefined ? { goal: option(raw.goal, goals, 'Цель') } : {}),
    ...(raw.name !== undefined ? { name: string(raw.name, 'Имя', 80, true) } : {}),
    ...(raw.sex !== undefined ? { sex: option(raw.sex, sexes, 'Пол') } : {}),
    ...(raw.activity !== undefined ? { activity: option(raw.activity, activities, 'Активность') } : {}),
    ...(raw.experience !== undefined ? { experience: option(raw.experience, experienceLevels, 'Опыт') } : {}),
    ...scalar('age', 1, 120, true), ...scalar('height', 50, 260), ...scalar('weight', 20, 500),
    ...scalar('targetWeight', 20, 500), ...scalar('years', 0, 100),
  } }
}

type Slot = [string | string[], number, number, number, number?]
interface ProgramDay { title: string; slots: Slot[]; roles: TrainingRole[]; lower?: boolean }
interface Program { id: ProgramId; goal: ProgramGoal; name: string; focus: string; format: string; description: string; min: number; max: number; level: string; days: ProgramDay[] }
const main = 'main'
const accessory = 'accessory'
const isolation = 'isolation'
const day = (title: string, slots: Slot[], roles: TrainingRole[], lower = false): ProgramDay =>
  ({ title, slots, roles, lower })
const pull = ['pulldown', 'pullup']
export const programs: Program[] = [
  { id: 'atlant', goal: 'mixed', name: 'Атлант', focus: 'Фундамент', format: 'Всё тело A/B', description: 'Освоение техники и базовых движений.', min: 2, max: 3, level: 'Начинающий', days: [
    day('Всё тело А', [['leg-press',3,8,12],['db-bench',3,8,12],['pulldown',3,8,12],['leg-curl',2,10,15],['plank',2,20,40]], [main,main,accessory,isolation,accessory]),
    day('Всё тело Б', [['goblet',3,8,12],['seat-row',3,8,12],['db-ohp',3,8,12],['bridge',2,10,15],['crunch',2,10,15]], [main,main,accessory,accessory,isolation]),
  ] },
  { id: 'prometheus', goal: 'hypertrophy', name: 'Прометей', focus: 'Мышечная масса', format: 'Верх / низ A/B', description: 'Чередование верха и низа с умеренным стартовым объёмом.', min: 3, max: 4, level: 'Продолжающий', days: [
    day('Верх А', [['bench',3,6,10],['pulldown',3,8,12],['seat-row',3,8,12],['lat-raise',2,12,15],['db-curl',2,10,15],['pushdown',2,10,15]], [main,accessory,accessory,isolation,isolation,isolation]),
    day('Низ А', [['squat',3,6,10],['rdl',3,8,12],['leg-press',2,8,12],['leg-curl',2,10,15],['calf-stand',2,10,15]], [main,accessory,accessory,isolation,isolation], true),
    day('Верх Б', [['inc-db',3,6,12],[['pullup','pulldown'],3,8,12],['db-row',2,8,12],['db-ohp',2,8,12],['hammer',2,10,15],['oh-triceps',2,10,15]], [main,main,accessory,accessory,isolation,isolation]),
    day('Низ Б', [['leg-press',3,8,12],['hip-thrust',3,8,12],['split',2,8,12],['leg-curl',2,10,15],['calf-sit',2,10,15]], [main,accessory,accessory,isolation,isolation], true),
  ] },
  { id: 'hercules', goal: 'strength', name: 'Геркулес', focus: 'Сила', format: 'Силовые А/Б/В', description: 'Базовые упражнения с увеличенными паузами между тяжёлыми подходами.', min: 3, max: 3, level: 'Уверенная техника базовых упражнений', days: [
    day('Силовая А', [['squat',3,3,5,240],['bench',3,3,5,240],['seat-row',3,6,8,150]], [main,main,accessory]),
    day('Силовая Б', [['deadlift',2,3,5,240],['ohp',3,3,5,240],[pull,3,6,8,150]], [main,main,accessory]),
    day('Силовая В', [['squat',3,5,6,180],['bench',3,5,6,180],['pulldown',3,8,10,150]], [main,main,accessory]),
  ] },
  { id: 'achilles', goal: 'hypertrophy', name: 'Ахилл', focus: 'Атлетическое телосложение', format: 'Жимы / тяги / ноги', description: 'Раздельные дни для жимов, тяг и ног.', min: 3, max: 6, level: 'Продолжающий или опытный', days: [
    day('Жимы', [['bench',3,6,10],['inc-db',2,8,12],['db-ohp',2,8,12],['lat-raise',2,10,15],['pushdown',2,10,15]], [main,accessory,accessory,isolation,isolation]),
    day('Тяги', [[pull,3,6,10],['seat-row',2,8,12],['db-row',2,8,12],['rear-fly',2,10,15],['db-curl',2,10,15]], [main,accessory,accessory,isolation,isolation]),
    day('Ноги', [['squat',3,6,10],['rdl',2,8,12],['leg-press',2,8,12],['leg-curl',2,10,15],['calf-stand',2,10,15],['crunch',2,10,15]], [main,accessory,accessory,isolation,isolation,isolation], true),
  ] },
  { id: 'spartacus', goal: 'mixed', name: 'Спартак', focus: 'Домашние тренировки', format: 'Всё тело A/B', description: 'Собственный вес с вариантами для гантелей и резинок.', min: 2, max: 3, level: 'Любой', days: [
    day('Дома А', [[['goblet','air-squat'],2,8,12],['pushup',2,6,12],[['band-row','db-row','pullup'],2,8,12],['bridge',2,10,15],['plank',2,20,40]], [main,main,accessory,accessory,accessory]),
    day('Дома Б', [[['lunge','reverse-lunge'],2,8,12],['pushup',2,6,12],[['db-row','band-row','pullup'],2,8,12],['calf-floor',2,10,15],['deadbug',2,8,12]], [main,main,accessory,isolation,accessory]),
  ] },
  { id: 'apollo', goal: 'mixed', name: 'Аполлон', focus: 'Форма и выносливость', format: 'Всё тело и кардио', description: 'Базовые упражнения и умеренная аэробная активность.', min: 2, max: 3, level: 'Любой', days: [
    day('Форма А', [[['leg-press','goblet','air-squat'],2,8,12],[['db-bench','pushup'],2,8,12],[['seat-row','band-row','db-row','pullup'],2,8,12],['plank',2,20,40]], [main,main,accessory,accessory]),
    day('Форма Б', [[['lunge','reverse-lunge'],2,8,12],[['db-ohp','pushup'],2,8,12],[['pulldown','band-row','db-row','pullup'],2,8,12],['bridge',2,10,15]], [main,main,accessory,accessory]),
  ] },
]

function findCatalog(id: string) { return catalogById.get('atlas-catalog-' + id) }
export const fullKit = Object.keys(equipmentNames).filter((entry) => entry !== 'none') as Equipment[]

function suitable(entry: CatalogExercise, answers: StartAnswers) {
  return entry.equipment === 'none' || answers.equipment.includes(entry.equipment)
}
export function prepareProgram(program: Program, answers: StartAnswers) {
  const intro = !answers.experience || answers.experience === 'new'
  const rest = program.id === 'hercules' ? 180 : 90
  const shorterSplit = program.id === 'achilles' && answers.frequency > 4
  let lacksEquipment = false
  let noPull = false
  const days = program.days.map(({ title, slots, roles, lower }, index) => {
    const rows = slots.flatMap(([choices, sets, min, max, pause], order) => {
      const found = (typeof choices === 'string' ? [choices] : choices).map(findCatalog)
        .find((entry) => entry && suitable(entry, answers))
      if (!found) {
        if (program.id === 'spartacus' || program.id === 'apollo') noPull = true
        else lacksEquipment = true
        return []
      }
      return [{ source: found, sets: intro || shorterSplit ? Math.min(2, sets) : sets, min, max, rest: pause ?? rest, order, role: roles[order] }]
    })
    const added = new Set<Accent>()
    const priority = (muscles: Muscle[]) => answers.priorities.find((key) => accentMuscles[key].some((muscle) => muscles.includes(muscle)))
    if (program.id !== 'hercules') rows.sort((a, b) => Number(!!priority(b.source.primaryMuscles)) - Number(!!priority(a.source.primaryMuscles)))
    if (!intro && !shorterSplit && program.id !== 'hercules') {
      for (const row of rows) {
        const group = priority(row.source.primaryMuscles)
        if (group && !added.size && row.sets < 3) { row.sets++; added.add(group) }
      }
    }
    const cardioSource = program.id === 'apollo' ? findCatalog(answers.equipment.includes('bike') ? 'bike' : 'walk') : undefined
    const cardio = cardioSource ? stageReference(cardioSource) : undefined
    const minutes = Math.ceil((240 + (cardio ? 600 : 0) + rows.reduce((sum, row) =>
      sum + row.sets * ((row.source.kind === 'timed' ? row.min : row.max * 3) + row.rest) + 45, 0)) / 60)
    return { title, rows, lower, minutes, cardio, id: `starter:${program.id}:${index + 1}` }
  })
  const maxMinutes = Math.max(...days.map((entry) => entry.minutes))
  const noviceLift = program.id === 'hercules' && (!answers.basicSkill || (answers.experience !== 'advanced' && answers.experience !== 'regular'))
  const reason = lacksEquipment ? 'Для этой программы не хватает выбранного оборудования.'
    : noviceLift ? 'Для этой программы сначала нужно освоить технику базовых упражнений.'
    : intro && (program.id === 'prometheus' || program.id === 'achilles') ? 'Программа рассчитана на спортсменов с опытом.'
    : answers.frequency < program.min || answers.frequency > (program.id === 'achilles' && answers.experience !== 'advanced' ? 3 : program.max)
      ? 'Частота вне диапазона этой программы.' : maxMinutes > answers.minutes ? 'Занятия выходят за доступное время.' : undefined
  return { ...program, days, maxMinutes, noPull, reason }
}
export const requiresManual = (answers: StartAnswers) => answers.limited || (answers.age !== undefined && answers.age < 18)
export function conflictingGoals(answers: StartAnswers) {
  return (answers.goal === 'muscle' && answers.secondaryGoal === 'fat') ||
    (answers.goal === 'fat' && answers.secondaryGoal === 'muscle')
}

export function starterScheduleMode(answers: StartAnswers) {
  return answers.scheduleMode ?? (answers.weekdays.length ? 'weekdays' : 'automatic')
}

export function rankPrograms(answers: StartAnswers) {
  if (requiresManual(answers)) return []
  const ranking: ProgramId[] = answers.venue === 'home' ? (answers.goal === 'form' || answers.goal === 'endurance' ? ['apollo','spartacus'] : ['spartacus','apollo'])
    : answers.goal === 'form' || answers.goal === 'fat' || answers.goal === 'endurance' ? ['apollo','atlant','spartacus']
    : !answers.experience || answers.experience === 'new' ? ['atlant','apollo','spartacus']
    : answers.goal === 'strength' ? (answers.secondaryGoal === 'muscle' ? ['hercules','prometheus','atlant','apollo'] : ['hercules','atlant','apollo'])
    : answers.split ? ['achilles','prometheus','atlant','apollo'] : (answers.secondaryGoal === 'strength' ? ['prometheus','hercules','atlant','apollo'] : ['prometheus','atlant','apollo'])
  return programs.map((program) => prepareProgram(program, answers))
    .filter((entry) => !entry.reason && (answers.venue !== 'home' || ['spartacus','apollo'].includes(entry.id)))
    .sort((a, b) => (ranking.includes(a.id) ? ranking.indexOf(a.id) : 10) - (ranking.includes(b.id) ? ranking.indexOf(b.id) : 10)).slice(0, 2)
}

export function starterProfile(a: StartAnswers): AthleteProfile | undefined {
  if (a.age === undefined || a.height === undefined || a.weight === undefined || !a.sex || !a.activity) return
  return parseProfile({ name: a.name ?? '', age: a.age, height: a.height, weight: a.weight, sex: a.sex,
    activity: a.activity, experience: a.years, frequency: a.frequency })
}

function makeTemplates(program: ReturnType<typeof prepareProgram>): WorkoutTemplate[] {
  return program.days.map((entry) => {
    const items: WorkoutTemplate['items'] = []
    const pendingWeights: NonNullable<WorkoutTemplate['pendingWeights']> = []
    entry.rows.forEach(({ source, sets, min, max, rest, role }, index) => {
      const common = { workSets: sets, warmupSets: 0, restSeconds: rest }
      const position = { id: `${entry.id}:p${index+1}`, exerciseId: source.id, ...(role ? { role } : {}) }
      const reps = { minReps: min, maxReps: max, rir: 3, secondsPerRep: 3, progression: 'double' as const }
      if (source.kind === 'timed') items.push({ ...position, prescription: { ...common, kind: 'timed', durationSeconds: min, progression: 'timed', durationStep: 5 } })
      else if (source.kind === 'bodyweight') items.push({ ...position, prescription: { ...common, ...reps, kind: 'bodyweight' } })
      else pendingWeights.push({ ...position, order: index, prescription: {
        ...common, ...reps, kind: source.kind, unit: 'kg', weightBasis: source.weightBasis, weightStep: 1,
      } })
    })
    const stages = { warmup: [{ id: entry.id + ':warmup', name: 'Суставная разминка', kind: 'timer', amount: 180 }],
      ...(entry.cardio ? { cardio: { name: entry.cardio.name, seconds: 600, reference: entry.cardio } } : {}) }
    return { id: entry.id, ...parseWorkoutDraft({ name: `${program.name} · ${entry.title}`, category: entry.lower ? 'lower' : 'upper', goal: program.goal,
      notes: program.noPull ? 'Для полноценной тяговой работы понадобится подходящее оборудование.' : '',
      warmupSeconds: 0, transitionSeconds: 45, stages, items, pendingWeights }) }
  })
}

export function buildStarterPlan(id: ProgramId, answers: StartAnswers, today: string, nutrition: NutritionSettings = defaultNutrition, storedProfile?: AthleteProfile) {
  if (requiresManual(answers)) throw new Error('Для этих условий доступна ручная настройка.')
  const program = programs.find((item) => item.id === id)
  if (!program) throw new Error('Программа не найдена.')
  const mode = starterScheduleMode(answers)
  if (mode === 'weekdays' && answers.weekdays.length !== answers.frequency) throw new Error('Выберите столько дней, сколько тренировок в неделю.')
  const prepared = prepareProgram(program, answers)
  if (prepared.reason) throw new Error(prepared.reason)
  const templates = makeTemplates(prepared)
  const profile = storedProfile ?? starterProfile(answers)
  const startWeight = answers.weight ?? profile?.weight
  const target = answers.targetWeight
  if (conflictingGoals(answers) && !answers.energyDirection) throw new Error('Выбери основное направление питания.')
  const energyGoal = conflictingGoals(answers)
    ? (answers.energyDirection === 'bulk' ? 'muscle' : answers.energyDirection === 'cut' ? 'fat' : 'form')
    : answers.goal
  const type: CyclePlan['type'] = startWeight !== undefined && target !== undefined
    ? energyGoal === 'muscle' && target > startWeight ? 'bulk'
      : energyGoal === 'fat' && target < startWeight ? 'cut' : answers.goal === 'recomp' ? 'recomp' : 'maintain'
    : answers.goal === 'recomp' ? 'recomp' : 'maintain'
  const schedule = parseSchedule({ first: today, templates: templates.map(({ id }) => id),
    mode, weekdays: answers.weekdays })
  const factors = { ...defaultFactors, heavy: { weightFactor: 1, setFactor: 1, rir: 3 } }
  const cycleName = id === 'prometheus' ? prepared.name : `${prepared.name} · старт`
  const cycle = parseCycle({ weekMode: 'start', id: `starter:${id}:cycle`, name: cycleName, start: today,
    end: dayString(dayNumber(today) + answers.weeks * 7 - 1), type, startWeight, targetWeight: target,
    activity: answers.activity ?? profile?.activity, frequency: answers.frequency, sequence: ['heavy', 'heavy', 'heavy', 'light'], factors, notes: '', schedule, overrides: {} })
  const planned = generateSchedule(cycle, schedule, today, templates)
  const intake = profile ? calculateNutrition({ profile, settings: nutrition, today, cycles: [cycle], planned, sessions: [] }, today) : undefined
  return { program: prepared, templates, profile, cycle, planned, intake }
}

export function starterTemplates(id: ProgramId, answers: StartAnswers) {
  const program = programs.find((entry) => entry.id === id)
  if (!program) throw new Error('Программа не найдена.')
  const prepared = prepareProgram(program, answers)
  if (prepared.reason) throw new Error(prepared.reason)
  return makeTemplates(prepared)
}
