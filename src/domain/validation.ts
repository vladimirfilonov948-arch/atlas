export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Некорректная запись.')
  return value as Record<string, unknown>
}

export function string(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new Error(`${label}: допустимая длина ${allowEmpty ? 0 : 1}–${max} символов.`)
  }
  return value.trim()
}

export function number(value: unknown, label: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${label}: введите ${integer ? 'целое число' : 'число'} от ${min} до ${max}.`)
  }
  return value
}

export function option<T extends object>(value: unknown, options: T, label: string): keyof T & string {
  if (typeof value !== 'string' || !Object.hasOwn(options, value)) throw new Error(`${label}: выберите значение из списка.`)
  return value as keyof T & string
}

