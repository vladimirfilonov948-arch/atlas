import { ArrowRight } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export function PageHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <header className="page-heading">
      <div><h1 id="page-title" tabIndex={-1}>{title}</h1>
      {description && <p>{description}</p>}</div>
      {action}
    </header>
  )
}

export function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return <span className="icon-tile"><Icon size={19} aria-hidden="true" /></span>
}

export function EmptyState({ icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="surface empty-state">
      <IconTile icon={icon} />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  )
}

export function SectionLink({ path, title, description, icon }: {
  path: string; title: string; description: string; icon: LucideIcon
}) {
  return (
    <Link to={path} className="surface section-link">
      <IconTile icon={icon} />
      <div className="min-w-0">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <ArrowRight className="section-arrow" size={17} aria-hidden="true" />
    </Link>
  )
}

export function PanelEmpty({ description, to, action }: { description: string; to: string; action: string }) {
  return <div className="dashboard-empty">
    <p className="data-description">{description}</p>
    <Link className="data-button" to={to}>{action}</Link>
  </div>
}
