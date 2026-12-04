import { strict as assert } from 'node:assert'
import { it } from 'vitest'
import { isDate } from '../../src/domain/dates'
import { parseMeasurement } from '../../src/domain/measurements'
import { defaultNutrition, distributeCalories, macroTargets, maintenanceEstimate, parseNutritionSettings } from '../../src/domain/nutrition'
import { parseCalories, parseWater } from '../../src/domain/wellness'
import { confirmActual } from '../../src/domain/sessionValidation'
import { press } from '../session-fixtures'
import { profile } from '../training-fixtures'

it('питание · 512 наборов с независимым балансом энергии и пропусками', () => {
  const seed = 0x16009663
  let state = seed
  const next = (exclusive: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % exclusive
  }
  for (let index = 0; index < 512; index++) {
    const person = { ...profile, age: 18 + next(60), weight: (530 + next(650)) / 10, height: 150 + next(61),
      sex: next(2) ? 'male' as const : 'female' as const }
    const factor = (120 + next(75)) / 100
    const ageAndSex = 5 * person.age + (person.sex === 'male' ? -5 : 161)
    const expected = Math.round(factor * (10 * person.weight + 6.25 * person.height - ageAndSex))
    assert.equal(maintenanceEstimate(person, { ...defaultNutrition, activityFactor: factor }).maintenance, expected)
    const manual = 1800 + next(2500)
    assert.equal(maintenanceEstimate(person, { ...defaultNutrition, mode: 'manual', manualMaintenance: manual }).maintenance, manual)
    const macros = macroTargets(manual, person.weight, 1.8, .8)!
    const energy = 4 * (macros.protein + macros.carbs) + 9 * macros.fat
    assert.ok(Math.abs(energy - manual) < .051)
    const training = Array.from({ length: 1 + next(7) }, (_, day) => (day + index) % (2 + next(3)) !== 0)
    const spread = next(601)
    const budgets = distributeCalories(manual, training, spread, 1650)
    assert.equal(budgets.reduce((sum, day) => sum + day, 0), manual * training.length)
    assert.ok(budgets.every(day => Number.isInteger(day) && day >= 1650))
    const entry = parseCalories({ date: '2024-02-29', protein: index % 2 ? 0 : undefined,
      fat: index % 3 ? 0 : undefined, carbs: 7, complete: false })
    assert.equal(entry.protein, index % 2 ? 0 : undefined)
    assert.equal(entry.fat, index % 3 ? 0 : undefined)
    assert.equal(entry.kcal, undefined)
  }
  console.log('CHAOS_NUTRITION', { seed, cases: 512, assertions: 4096 })
})

it('границы дат, воды, замеров, настроек и подтверждённого факта', () => {
  for (const [date, valid] of [
    ['2000-02-29', true], ['2100-02-29', false], ['2024-02-29', true],
    ['2023-02-29', false], ['2026-04-31', false], ['2026-12-31', true], ['2027-01-01', true],
  ] as const) assert.equal(isDate(date), valid)
  for (const bad of [Infinity, NaN, -1, 2001]) assert.throws(() => parseNutritionSettings({
    ...defaultNutrition, dayDifference: bad,
  }))
  for (const bad of [Infinity, NaN, -1]) {
    assert.throws(() => parseWater({ id: 'water', date: '2024-02-29', ml: bad }))
    assert.throws(() => parseMeasurement({ id: 'weigh', metric: 'weight', date: '2024-02-29', value: bad, notes: '', createdAt: 1 }))
    assert.throws(() => parseCalories({ date: '2024-02-29', kcal: bad, complete: true }))
  }
  for (const bad of ['', '0', '-1', '1.1', '10001', 'Infinity', '1e100', 'три']) {
    assert.throws(() => confirmActual(press.prescription, {
      reps: bad, weight: '0', rir: '', seconds: '', technique: '', pain: false, notes: '',
    }))
  }
})
