import { createBackup } from '../src/data/backup'
import { createSession, finishSession } from '../src/domain/sessions'
import { dayNumber, dayString } from '../src/domain/dates'
import { wellnessDefaults } from '../src/domain/wellness'
import { defaultNutrition } from '../src/domain/nutrition'
import type { Exercise, Prescription, WorkoutTemplate } from '../src/domain/workouts'
import type { TrainingCycle } from '../src/domain/training'
import { profile, plan } from '../tests/training-fixtures'
import { press, template } from '../tests/session-fixtures'

export const date = '2026-12-01'
export const at = new Date(date + 'T12:00:00').getTime()
const weighted = { ...press.prescription, kind:'external' as const, unit:'kg' as const, weightBasis:'total' as const,
  baseWeight: 37.125, weightStep: .375, minReps: 4, maxReps: 9, rir: 3, secondsPerRep: 4,
  workSets: 5, warmupSets: 2, restSeconds: 133, progression: 'double' as const }
// 37.125 × 75% = 27.84375. The nearest available load is 74 steps of 0.375 kg.
export const lightWeekWeight = 27.75
const rep = { restSeconds: 53, workSets: 4, warmupSets: 1, minReps: 7, maxReps: 13, secondsPerRep: 2.5, rir: 1 }
const prescriptions: Prescription[] = [
  weighted,
  { ...weighted, ...rep, kind: 'weighted', unit: 'lb', baseWeight: 12.75, progression: 'linear' },
  { ...weighted, ...rep, kind: 'assisted', baseWeight: 19.25, weightStep: .75, progression: 'linear' },
  { ...rep, kind: 'bodyweight', progression: 'manual' },
  { kind: 'timed', progression: 'timed', durationSeconds: 95, durationStep: 7, restSeconds: 32, workSets: 5, warmupSets: 0 },
]
export const longExercise = 'Тяга гантели к поясу с паузой и упором на наклонной скамье для акцента на широчайшую мышцу спины'
export const longProgram = 'Индивидуальная программа для задней цепи с чередованием диапазонов и контролируемым темпом каждого подхода'
const names = [longExercise, 'Подтягивания с дополнительным отягощением', 'Подтягивания с регулируемым противовесом', 'Отжимания с узкой постановкой рук', 'Планка с нейтральным положением таза']
export const exercises: Exercise[] = prescriptions.map((prescription, i) => ({
  ...press, id: 'extreme-exercise-' + i, name: names[i]!, prescription,
  primaryMuscles: i === 4 ? ['abs'] : ['lats','lowerBack'], secondaryMuscles: i === 4 ? [] : ['biceps', 'rearDelts'],
}))
export const program: WorkoutTemplate = {
  ...template, id: 'extreme-template', name: longProgram,
  items: exercises.map((exercise,i) => ({ id: 'extreme-position-' + i, exerciseId: exercise.id, prescription: exercise.prescription })),
  transitionSeconds: 7,
  stages: { warmup: [{ id:'warmup-a', name:'Развести плечи и проверить положение лопаток перед тяжёлыми подходами', kind:'check' },
    { id:'warmup-b', name:'Мобилизация плеч', kind:'timer', amount:37 }],
    cardio: { name:'Дорожка с чередованием темпа', seconds:360, distance:1.75 },
    cooldown: [{ id:'cooldown-a', name:'Растяжка грудных мышц', kind:'reps', amount:13 }] },
}
export function fixture(weeks: 4 | 8 | 12, theme: 'light'|'dark', profileIndex = 0) {
  const end = dayNumber(date) + 2
  const start = end + 1 - 7 * weeks
  const cycle: TrainingCycle = { ...plan, id: 'extreme-cycle', name: 'Индивидуальный тренировочный цикл с контрольными неделями',
    start: dayString(start), end: dayString(end), type: profileIndex === 1 ? 'cut' : 'bulk', startWeight: 94,
    targetWeight: profileIndex === 1 ? 90 : 97, weekMode:'start', overrides:{}, frequency: 3,
    sequence:['heavy','medium','heavy','light'] }
  let id = 0
  const sessions = []
  for (let week = 0; week < weeks; week++) for (const offset of [0,2,4]) {
    const day = start + week * 7 + offset
    if (day >= dayNumber(date) || (week * 3 + offset) % 8 === 5) continue
    const timestamp = new Date(dayString(day)+'T12:00:00').getTime()
    const active = createSession(program, exercises, [cycle], timestamp, () => 'extreme-' + ++id, [], true, dayString(day))
    for (const exercise of active.exercises) {
      let work = 0
      for (const set of exercise.sets) {
        if (set.kind !== 'work') continue
        work++
        if (work === 4 && week % 4 === 2) continue
        const drift = profileIndex === 1 ? 0 : profileIndex === 2 ? -(week % 7) : week % 7
        set.status = 'done'
        set.endedAt = timestamp + 2000 * work
        set.actual = { ...(exercise.base.kind === 'timed' ? { seconds: 95 + drift } :
          { reps: Math.max(1, (set.target.minReps ?? 8) + drift), ...(set.target.weight !== undefined ? {weight: set.target.weight} : {}) }),
          pain: false, notes:'', technique: 'good', rir: 3 }
      }
    }
    sessions.push(finishSession(active, timestamp+2_700_000))
  }
  const athlete = { ...profile, name: 'Синтетический профиль ' + (profileIndex + 1),
    age: [34,52,22][profileIndex]!, sex: profileIndex === 1 ? 'female' as const : 'male' as const,
    height:[195,168,181][profileIndex]!, weight:[94,68,85][profileIndex]!, frequency: 3 }
  const planned = [date, dayString(dayNumber(date)+1)].map((day,i) => ({
    id:'extreme-planned-'+i, date:day, cycleId:cycle.id, templateId:program.id, source:'manual' as const,
    manual:true, status:'planned' as const,
  }))
  return createBackup({ settings:{theme}, profile:athlete, cycles:[cycle], sessions, exercises,
    templates:[program], planned,
    nutrition:{ ...defaultNutrition, dayDifference: 525 },
    measurements:Array.from({length: 20}, (_,i) => ({
      id:'extreme-weight-'+i, metric:'weight', date:dayString(dayNumber(date)-20+i), value:athlete.weight + i*.075, createdAt:at - (20-i)*86400000, notes:'' })),
    wellness:{...wellnessDefaults, calories:true, water:true, electrolytes:true, periods:profileIndex===1,
      helpSeen:['/','/calendar','/dashboard','/nutrition','/workouts','/analytics','/settings','/measurements']},
    caloriesLog: Array.from({length:6}, (_,i) => ({ date:dayString(dayNumber(date)-i), kcal:3200+i*83, protein:187.5, fat:78, carbs:315, complete:i>0 })),
    waterLog: Array.from({length:6}, (_,i) => ({ id:'extreme-water-'+i, date:dayString(dayNumber(date)-Math.floor(i/3)), ml:375+i*150, createdAt:at-i*3600000 })),
  })
}
