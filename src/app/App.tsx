import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { RouteObject } from 'react-router-dom'
import { PageHeading } from '../components/ui'
import { AssistantPage } from "../features/AssistantPage"
import { HomePage } from '../features/HomePage'
import { SectionPage } from '../features/SectionPage'
import { SettingsPage } from '../features/SettingsPage'
import { MeasurementsPage } from '../features/measurements/MeasurementsPage'
import { AppShell } from './AppShell'
import { allSections, home, sections, settings } from './sections'
import { ThemeProvider } from './theme'

export const appRoutes: RouteObject[] = [{
  hydrateFallbackElement: <p className="app-loading" role="status">Загрузка АТЛАСА…</p>,
  element: <ThemeProvider><AppShell /></ThemeProvider>,
  children: [
    { index: true, element: <AssistantPage /> },
    { path: '/dashboard', element: <HomePage /> },
    { path: '/start', lazy: async () => ({ Component: (await import('../features/starter/StarterPage')).StarterPage }) },
    { path: sections.calendar.path, lazy: async () => ({ Component: (await import('../features/calendar/CalendarPage')).CalendarPage }) },
    { path: sections.workouts.path, lazy: async () => ({ Component: (await import('../features/workouts/WorkoutsPage')).WorkoutsPage }) },
    { path: '/workouts/exercises/:exerciseId', lazy: async () => ({
      Component: (await import('../features/passport/ExercisePassportPage')).ExercisePassportPage,
    }) },
    { path: '/workouts/session/:sessionId', lazy: async () => ({
      Component: (await import('../features/sessions/SessionPage')).SessionPage,
    }) },
    { path: '/workouts/progression/:templateId/:positionId', lazy: async () => ({
      Component: (await import('../features/progression/PositionPage')).PositionPage,
    }) },
    { path: sections.nutrition.path, lazy: async () => ({ Component: (await import('../features/nutrition/NutritionPage')).NutritionPage }) },
    { path: sections.measurements.path, element: <MeasurementsPage /> },
    { path: sections.analytics.path, lazy: async () => ({ Component: (await import('../features/insights/AnalyticsPage')).AnalyticsPage }) },
    ...allSections.filter((section) => ![sections.calendar, sections.workouts, sections.nutrition, sections.analytics, sections.measurements].some((done) => done === section))
      .map((section) => ({ path: section.path, element: <SectionPage section={section} /> })),
    { path: settings.path, element: <SettingsPage /> },
    { path: '*', element: <>
      <PageHeading title="Страница не найдена" />
      <Link className="return-link" to={home.path}>
        <ArrowLeft size={16} aria-hidden="true" /> На главную
      </Link>
    </> },
  ],
}]
