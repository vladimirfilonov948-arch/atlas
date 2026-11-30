import {
  Activity, CalendarDays, ChartNoAxesCombined, Dumbbell, House, Settings, Utensils,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

interface Destination {
  path: string
  title: string
  icon: LucideIcon
}

interface Section extends Destination {
  description: string
  emptyTitle: string
}

export const home = { path: '/', title: 'Ассистент', icon: Dumbbell } as const satisfies Destination
export const settings = { path: '/settings', title: 'Настройки', icon: Settings } as const satisfies Destination

export const sections = {
  calendar: {
    path: '/calendar', title: 'Календарь', icon: CalendarDays,
    description: 'Тренировочные циклы и расписание', emptyTitle: 'В календаре пока пусто',
  },
  workouts: {
    path: '/workouts', title: 'Тренировки', icon: Dumbbell,
    description: 'Программы и упражнения', emptyTitle: 'Тренировок пока нет',
  },
  nutrition: {
    path: '/nutrition', title: 'Питание', icon: Utensils,
    description: 'Калорийность, БЖУ и вода', emptyTitle: 'Записей о питании пока нет',
  },
  measurements: {
    path: '/measurements', title: 'Замеры', icon: Activity,
    description: 'Вес и параметры тела', emptyTitle: 'Замеров пока нет',
  },
  analytics: {
    path: '/analytics', title: 'Аналитика', icon: ChartNoAxesCombined,
    description: 'Динамика и результаты', emptyTitle: 'Данных для аналитики пока нет',
  },
} as const satisfies Record<string, Section>

export type AppSection = (typeof sections)[keyof typeof sections]
export const allSections = Object.values(sections)
export const dashboard = { path: '/dashboard', title: 'Дашборд', icon: House }
export const primaryNavigation = [home, dashboard, sections.calendar, sections.nutrition]
export const moreNavigation = [sections.workouts, sections.measurements, sections.analytics]
export const navigation = [...primaryNavigation, ...moreNavigation]
