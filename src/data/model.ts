import type { CardLayouts } from '../domain/cardLayouts'
import type { CaloriesEntry, PeriodEntry, WaterEntry, WellnessSettings } from '../domain/wellness'
import type { Onboarding } from '../domain/starterPrograms'
import type { LibraryPreferences } from '../domain/libraryPreferences'
import type { Measurement, MeasurementMetric } from '../domain/measurements'
import type { NutritionAdjustment } from '../domain/adaptation'
import type { NutritionSettings } from '../domain/nutrition'
import type { PlannedWorkout } from '../domain/schedule'
import type { ProgressionChange, ProgressionRecord, ProgressionState } from '../domain/progression'
import type { WorkoutSession } from '../domain/sessions'
import type { Exercise, WorkoutTemplate } from '../domain/workouts'
import type { AthleteProfile, TrainingCycle } from '../domain/training'

export const themes = ['system', 'light', 'dark'] as const
export type Theme = typeof themes[number]

export function isTheme(value: unknown): value is Theme {
  return themes.some((theme) => theme === value)
}

export interface AtlasData {
  settings: { theme?: Theme; cardLayouts?: CardLayouts }
  wellness?: WellnessSettings
  periods?: PeriodEntry[]
  waterLog?: WaterEntry[]
  caloriesLog?: CaloriesEntry[]
  onboarding?: Onboarding
  libraryPreferences?: LibraryPreferences
  profile?: AthleteProfile
  nutrition?: NutritionSettings
  measurements?: Measurement[]
  measurementMetrics?: MeasurementMetric[]
  nutritionAdjustments?: NutritionAdjustment[]
  cycles?: TrainingCycle[]
  exercises?: Exercise[]
  templates?: WorkoutTemplate[]
  sessions?: WorkoutSession[]
  planned?: PlannedWorkout[]
  nextGoals?: import('../domain/nextGoals').NextGoal[]
  progressionStates?: ProgressionState[]
  progressionRecords?: ProgressionRecord[]
  progressionHistory?: ProgressionChange[]
}

export type SettingsRecord =
  | { key: 'theme'; value: Theme }
  | { key: 'card-layouts'; value: CardLayouts }
  | { key: 'last-export'; value: string }
  | { key: 'onboarding'; value: Onboarding }

export class AtlasDataError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AtlasDataError'
  }
}

export interface NutritionRecord {
  key: 'nutrition'
  value: NutritionSettings
}
