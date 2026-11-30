import { defaultFactors, defaultSequence } from '../src/domain/training'
import type { AthleteProfile, CyclePlan } from '../src/domain/training'

export const profile: AthleteProfile = {
  name: 'Иван', age: 30, sex: 'male', height: 182, weight: 80,
  activity: 'moderate', experience: 2, frequency: 3,
}

export const plan: CyclePlan = {
  name: 'Зимний цикл', type: 'bulk', start: '2024-02-28', end: '2024-04-02',
  startWeight: 80, targetWeight: 82, activity: 'moderate', frequency: 3,
  notes: 'Первая программа', sequence: defaultSequence, factors: defaultFactors,
}
