const millisecondsPerDay = 86_400_000
const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function dayNumber(value: string): number {
  return Date.parse(`${value}T00:00:00Z`) / millisecondsPerDay
}

export function dayString(day: number): string {
  return new Date(day * millisecondsPerDay).toISOString().slice(0, 10)
}

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01' || value > '9998-12-31') return false
  const day = dayNumber(value)
  return Number.isInteger(day) && dayString(day) === value
}

export function todayDate(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function monday(day: number): number {
  const weekday = new Date(day * millisecondsPerDay).getUTCDay()
  return day - (weekday + 6) % 7
}

export function moveMonth(month: string, delta: number): string {
  const [year, index] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year ?? 1900, (index ?? 1) - 1 + delta, 1))
  if (date.getUTCFullYear() < 1900) return '1900-01'
  if (date.getUTCFullYear() > 9998) return '9998-12'
  return date.toISOString().slice(0, 7)
}

export function monthGrid(month: string): string[] {
  const start = monday(dayNumber(`${month}-01`))
  const end = dayNumber(`${moveMonth(month, 1)}-01`) - 1
  const last = month === '9998-12' ? dayNumber('9998-12-31') : end
  return Array.from({ length: monday(last) + 7 - start }, (_, index) => dayString(start + index))
}

export function formatDay(date: string) {
  return dayFormat.format(dayNumber(date) * millisecondsPerDay)
}

export function formatMonth(month: string) {
  return monthFormat.format(dayNumber(`${month}-01`) * millisecondsPerDay)
}
