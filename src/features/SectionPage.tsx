import type { AppSection } from '../app/sections'
import { EmptyState, PageHeading } from '../components/ui'

export function SectionPage({ section }: { section: AppSection }) {
  return (
    <>
      <PageHeading title={section.title} description={section.description} />
      <EmptyState icon={section.icon} title={section.emptyTitle} />
    </>
  )
}
