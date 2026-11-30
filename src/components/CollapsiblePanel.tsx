import { useState } from 'react'
import type { ReactNode } from 'react'

export function CollapsiblePanel({ title, children, defaultOpen = false, className = '', label }: {
  title: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string; label?: string
}) {
  const [expanded, setExpanded] = useState(defaultOpen)
  return <details className={className} open={expanded} aria-label={label}
    onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary aria-expanded={expanded}>{title}</summary>
    {children}
  </details>
}
