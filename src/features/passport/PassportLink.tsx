import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'

export function PassportLink({ id, children = 'Паспорт упражнения', className = 'return-link', from, query, label }: {
  id: string; children?: ReactNode; className?: string; from?: string; query?: string; label?: string
}) {
  const location = useLocation()
  return <Link className={className} aria-label={label} to={'/workouts/exercises/' + encodeURIComponent(id) + (query ? '?' + query : '')}
    state={{ passportFrom: from ?? location.pathname + location.search + location.hash }}>{children}</Link>
}

export function passportPath(value: unknown) {
  return typeof value === 'string' && /^\/(?:workouts(?:\/|\?|$)|analytics(?:\?|#|$)|dashboard(?:\?|#|$)|calendar(?:\?|#|$)|$)/.test(value)
    ? value : undefined
}
