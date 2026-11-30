import { number, option, record, string } from './validation'

export const layoutSections = {
  dashboard: true, nutrition: true, analytics: true, measurements: true,
  settings: true, calendar: true, assistant: true,
} as const
export type LayoutSection = keyof typeof layoutSections
export type LayoutDevice = 'mobile' | 'desktop'
export type CardSize = 'S' | 'M' | 'L'
export type CardPosition = { id: string; size?: CardSize; rank?: number; column?: 1 | 2; hidden?: boolean; open?: boolean }
export type CardLayout = CardPosition[]
export type CardLayouts = Partial<Record<LayoutSection, Partial<Record<LayoutDevice, CardLayout>>>>

export function parseCardLayout(input: unknown): CardLayout {
  if (!Array.isArray(input) || input.length > 100) throw new Error('Некорректный список карточек.')
  const ids = new Set<string>()
  return input.map((item) => {
    const row = record(item)
    const id = string(row.id, 'Карточка', 60)
    if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(id) || ids.has(id)) throw new Error('Некорректный идентификатор карточки.')
    ids.add(id)
    const position: CardPosition = { id }
    if (row.rank !== undefined) position.rank = number(row.rank, 'Порядок', 0, 100, true)
    if (row.size !== undefined) position.size = option(row.size, { S: true, M: true, L: true }, 'Размер')
    if (row.column !== undefined) {
      if (row.column !== 1 && row.column !== 2) throw new Error('Некорректная колонка.')
      position.column = row.column
    }
    for (const key of ['hidden', 'open'] as const) {
      if (row[key] === undefined) continue
      if (typeof row[key] !== 'boolean') throw new Error('Некорректное состояние карточки.')
      position[key] = row[key]
    }
    return position
  })
}

export function parseCardLayouts(input: unknown): CardLayouts {
  return Object.fromEntries(Object.entries(record(input)).map(([key, value]) => {
    const section = option(key, layoutSections, 'Раздел')
    const devices = record(value)
    if (Object.keys(devices).some(device => device !== 'mobile' && device !== 'desktop')) throw new Error('Некорректный тип экрана.')
    return [section, Object.fromEntries(Object.entries(devices).map(([device, rows]) => [device, parseCardLayout(rows)]))]
  }))
}
