import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function Stat({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return <div className="analytics-stat">
    <dt><Icon size={16} aria-hidden />{label}</dt>{' '}
    <dd>{children}</dd>
  </div>
}
