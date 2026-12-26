import type { ComponentProps, ReactNode } from 'react'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="atlas-field"><span>{label}</span>{children}</label>
}

export function Choices({ options, ...props }: ComponentProps<'select'> & { options: Record<string, string> }) {
  return (
    <select {...props}>
      {Object.entries(options).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
    </select>
  )
}

export function formText(data: FormData, field: string): string {
  return String(data.get(field) ?? '')
}

export function formNumber(data: FormData, field: string): number {
  const value = formText(data, field).trim()
  return value ? Number(value.replace(',', '.')) : NaN
}

export function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : 'Не удалось выполнить операцию.'
}
