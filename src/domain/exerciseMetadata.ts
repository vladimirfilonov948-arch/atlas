import { option, record, string } from './validation'

export const muscles = {
  chest: 'Грудь', lats: 'Широчайшие мышцы спины', upperBack: 'Верх спины', lowerBack: 'Поясница',
  frontDelts: 'Передние дельты', sideDelts: 'Средние дельты', rearDelts: 'Задние дельты',
  biceps: 'Бицепс', triceps: 'Трицепс', forearms: 'Предплечья', quads: 'Квадрицепс',
  hamstrings: 'Задняя поверхность бедра', glutes: 'Ягодицы', calves: 'Икры', abs: 'Мышцы живота',
} as const

export const loadKinds = {
  external: 'Внешнее отягощение',
  bodyweight: 'Собственный вес',
  weighted: 'Собственный вес с отягощением',
  assisted: 'С противовесом',
  timed: 'На время',
} as const
export const weightBases = { total: 'Суммарный вес', perDumbbell: 'Вес одной гантели' } as const

export const equipmentNames = { barbell: 'Штанга', dumbbells: 'Гантели', machine: 'Тренажёр', cable: 'Блок',
  band: 'Резинка', none: 'Без оборудования', bar: 'Турник', bars: 'Брусья', belt: 'Пояс с отягощением',
  treadmill: 'Беговая дорожка', bike: 'Велотренажёр', elliptical: 'Эллипсоид', rower: 'Гребной тренажёр' } as const
export type Equipment = keyof typeof equipmentNames
export type LoadKind = keyof typeof loadKinds
export type Muscle = keyof typeof muscles


export const activityStages = { warmup: 'Разминка', cardio: 'Кардио', cooldown: 'Заминка' } as const

export function muscleList(value: unknown): Muscle[] {
  if (!Array.isArray(value) || value.length > Object.keys(muscles).length) throw new Error('Выберите группы мышц из списка.')
  const list = Array.from(value, (item) => option(item, muscles, 'Группа мышц'))
  if (new Set(list).size !== list.length) throw new Error('Группа мышц указана повторно.')
  return list
}

export interface ActivityReference {
  id: string
  name: string
  aliases: string
  notes: string
  stage: keyof typeof activityStages
  equipment: Equipment
  kind: LoadKind
  weightBasis: keyof typeof weightBases
  primaryMuscles: Muscle[]
  secondaryMuscles: Muscle[]
}

export function parseActivityReference(input: unknown): ActivityReference {
  const row = record(input)
  const primaryMuscles = muscleList(row.primaryMuscles)
  const secondaryMuscles = muscleList(row.secondaryMuscles)
  if (primaryMuscles.some((muscle) => secondaryMuscles.includes(muscle))) throw new Error('Группы мышц пересекаются.')
  return { id: string(row.id, 'Идентификатор активности', 100), name: string(row.name, 'Активность', 120),
    aliases: string(row.aliases, 'Альтернативные названия', 240, true), notes: string(row.notes, 'Описание', 4000, true),
    stage: option(row.stage, activityStages, 'Этап'), equipment: option(row.equipment, equipmentNames, 'Оборудование'),
    kind: option(row.kind, loadKinds, 'Тип нагрузки'), weightBasis: option(row.weightBasis, weightBases, 'Способ учёта веса'),
    primaryMuscles, secondaryMuscles }
}
