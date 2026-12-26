import type { NextGoal } from '../domain/nextGoals'
import type { CaloriesEntry, PeriodEntry, WaterEntry, WellnessSettings } from '../domain/wellness'
import { restoreSessionMuscles } from '../domain/sessionValidation'
import type { LibraryPreferences } from '../domain/libraryPreferences'
import type { Measurement, MeasurementMetric } from '../domain/measurements'
import type { NutritionAdjustment } from '../domain/adaptation'
import type { PlannedWorkout } from '../domain/schedule'
import type { ProgressionChange, ProgressionRecord, ProgressionState } from '../domain/progression'
import type { WorkoutSession } from '../domain/sessions'
import type { Exercise, WorkoutTemplate } from '../domain/workouts'
import Dexie from 'dexie'
import type { EntityTable } from 'dexie'
import type { AtlasBackup } from './backup'
import type { AthleteProfile, TrainingCycle } from '../domain/training'
import type { NutritionRecord, SettingsRecord } from './model'

export const atlasDatabaseName = 'atlas'

interface RecoveryRecord {
  key: 'before-import'
  backup: AtlasBackup
}

export class AtlasDatabase extends Dexie {
  declare wellness: EntityTable<WellnessSettings & { key: 'wellness' }, 'key'>
  declare periods: EntityTable<PeriodEntry, 'id'>
  declare waterLog: EntityTable<WaterEntry, 'id'>
  declare caloriesLog: EntityTable<CaloriesEntry, 'date'>
  declare measurements: EntityTable<Measurement, 'id'>
  declare measurementMetrics: EntityTable<MeasurementMetric, 'id'>
  declare nutritionAdjustments: EntityTable<NutritionAdjustment, 'id'>
  declare nutrition: EntityTable<NutritionRecord, 'key'>
  declare libraryPreferences: EntityTable<LibraryPreferences & { key: 'library' }, 'key'>
  declare settings: EntityTable<SettingsRecord, 'key'>
  declare recovery: EntityTable<RecoveryRecord, 'key'>

  declare profiles: EntityTable<AthleteProfile & { id: 'athlete' }, 'id'>
  declare cycles: EntityTable<TrainingCycle, 'id'>

  declare exercises: EntityTable<Exercise, 'id'>
  declare templates: EntityTable<WorkoutTemplate, 'id'>

  declare planned: EntityTable<PlannedWorkout, 'id'>
  declare sessions: EntityTable<WorkoutSession, 'id'>

  declare nextGoals: EntityTable<NextGoal, 'id'>
  declare progressionStates: EntityTable<ProgressionState, 'id'>
  declare progressionRecords: EntityTable<ProgressionRecord, 'id'>
  declare progressionHistory: EntityTable<ProgressionChange, 'id'>

  constructor(name = atlasDatabaseName) {
    super(name)
    this.version(1).stores({ settings: 'key' })
    // Add recovery without rewriting the settings table.
    this.version(2).stores({ recovery: 'key' })
    this.version(3).stores({ profiles: 'id', cycles: 'id' })
    this.version(4).stores({ exercises: 'id', templates: 'id' })
    this.version(5).stores({ sessions: 'id, &activeKey' })
    this.version(6).stores({
      progressionStates: 'id, templateId',
      progressionRecords: 'id, sourceId, [templateId+positionId]',
      progressionHistory: 'id, [templateId+positionId]',
    })
    this.version(7).stores({ planned: 'id, cycleId, templateId, &sessionId' })
    this.version(8).stores({ nutrition: 'key' })
    this.version(9).stores({ measurements: 'id, metric, date', measurementMetrics: 'id', nutritionAdjustments: 'id, cycleId, date' })
    this.version(10).stores({ libraryPreferences: 'key' }).upgrade(async (transaction) => {
      const exercises: Exercise[] = await transaction.table('exercises').toArray()
      const unique = new Map(exercises.map((exercise) => [exercise.id, exercise]))
      await transaction.table('sessions').toCollection().modify((session, context) => {
        const restored = restoreSessionMuscles(session, unique)
        if (restored !== session) context.value = restored
      })
    })
    this.version(11).stores({ wellness: 'key', periods: 'id, start', waterLog: 'id, date', caloriesLog: 'date' })
    this.version(12).stores({ nextGoals: 'id, &token, exerciseId' })
  }
}
