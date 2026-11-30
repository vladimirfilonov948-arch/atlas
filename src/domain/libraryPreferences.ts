import { parseActivityReference } from './exerciseMetadata'
import type { ActivityReference } from './exerciseMetadata'
import { defaultFactors, defaultSequence, parseLoad, weekTypes } from './training'
import type { CyclePlan, WeekType } from './training'
import { option, record, string } from './validation'

export interface PeriodScenario {
  id: string
  name: string
  description: string
  sequence: WeekType[]
  factors: CyclePlan['factors']
}

export const builtInScenarios: PeriodScenario[] = [
  { id: 'wave', name: 'Волновая периодизация', description: 'Две тяжёлые недели с промежуточным снижением нагрузки.', sequence: defaultSequence },
  { id: 'steps', name: 'Ступенчатая периодизация', description: 'Нагрузка растёт три недели, затем снижается.', sequence: ['light', 'medium', 'heavy', 'light'] },
  { id: 'steady', name: 'Постоянная нагрузка', description: 'Одинаковый тип нагрузки каждую неделю.', sequence: ['medium', 'medium', 'medium', 'medium'] },
  { id: 'deload', name: 'Накопление и разгрузка', description: 'Три нагрузочные недели и одна разгрузочная.', sequence: ['medium', 'heavy', 'heavy', 'light'] },
].map((row) => ({ ...row, sequence: row.sequence as WeekType[], factors: defaultFactors }))

export const panelNames = {
  cycle: 'Текущий тренировочный цикл', today: 'Сегодняшняя тренировка', next: 'Следующая тренировка',
  nutrition: 'Питание на сегодня', weight: 'Динамика массы тела', completion: 'Выполнение тренировочного плана',
  profile: 'Тренировочный профиль', strength: 'Силовой прогресс', records: 'Личные рекорды', adaptation: 'Адаптация питания',
  intake: 'Записанные калории', water: 'Чистая вода', nextGoals: 'Цели следующей тренировки', recovery: 'Восстановление', starter: 'Персональный старт',
} as const
export type PanelId = keyof typeof panelNames
export interface HomePanel { id: PanelId; visible: boolean }
export const defaultPanels: HomePanel[] = (Object.keys(panelNames) as PanelId[]).map((id) => ({
  id, visible: ['cycle', 'today', 'next', 'nutrition', 'weight', 'completion', 'starter'].includes(id),
}))

export interface LibraryPreferences { scenarios: PeriodScenario[]; activities: ActivityReference[]; hiddenCatalog: string[]; panels: HomePanel[] }
export const defaultLibraryPreferences: LibraryPreferences = { scenarios: [], activities: [], hiddenCatalog: [], panels: defaultPanels }

export function parseScenario(input: unknown): PeriodScenario {
  const row = record(input)
  const factors = record(row.factors)
  if (!Array.isArray(row.sequence) || row.sequence.length < 1 || row.sequence.length > 12) throw new Error('Нужно от 1 до 12 недель.')
  return { id: string(row.id, 'Сценарий', 100), name: string(row.name, 'Название', 120),
    description: string(row.description, 'Описание', 500, true),
    sequence: Array.from(row.sequence, (value) => option(value, weekTypes, 'Тип недели')),
    factors: { heavy: parseLoad(factors.heavy), medium: parseLoad(factors.medium), light: parseLoad(factors.light) } }
}

export function parseLibraryPreferences(input: unknown): LibraryPreferences {
  const row = record(input)
  if (!Array.isArray(row.scenarios) || !Array.isArray(row.hiddenCatalog) || !Array.isArray(row.panels)) throw new Error('Некорректные настройки библиотек.')
  const scenarios = Array.from(row.scenarios, parseScenario)
  const ids = new Set(builtInScenarios.map(({ id }) => id))
  for (const item of scenarios) {
    if (ids.has(item.id)) throw new Error('Повтор сценария.')
    ids.add(item.id)
  }
  const panels = Array.from(row.panels, (value) => {
    const panel = record(value)
    if (typeof panel.visible !== 'boolean') throw new Error('Проверь видимость панели.')
    return { id: option(panel.id, panelNames, 'Панель'), visible: panel.visible }
  })
  if (new Set(panels.map(({ id }) => id)).size !== panels.length) throw new Error('Повтор панели.')
  const entries = row.activities ?? []
  if (!Array.isArray(entries)) throw new Error('Некорректные активности.')
  const activities = Array.from(entries, parseActivityReference)
  if (new Set(activities.map(({ id }) => id)).size !== activities.length) throw new Error('Повтор активности.')
  return { scenarios, activities, hiddenCatalog: [...new Set(Array.from(row.hiddenCatalog, (id) => string(id, 'Упражнение', 100)))],
    panels: [...panels, ...defaultPanels.filter(({ id }) => !panels.some((panel) => panel.id === id))] }
}
