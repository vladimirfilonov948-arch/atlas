import type { ProgressionPolicy } from './progression'
import type { SetActual, SetTarget } from './sessions'
import type { Prescription, WorkGoal } from './workouts'

export const sameWeight = (left: number | undefined, right: number | undefined) =>
  left === right || (left !== undefined && right !== undefined && Math.abs(left - right) <= 1e-8)

// The measured weight is a known equipment setting. Preserve its offset from zero (e.g. a sled).
export function scaledWeight(weight: number, ratio: number, plan: Prescription) {
  if (!('weightStep' in plan) || ratio === 1) return weight
  const calculated = plan.kind === 'assisted' ? weight / ratio : weight * ratio
  const step = plan.weightStep
  const steps = Math.min(Math.floor((2000 - weight) / step + 1e-8), Math.round((calculated - weight) / step))
  return Math.max(0, Number((weight + steps * step).toFixed(9)))
}

export function goalFromTarget(plan: Prescription, target: SetTarget): WorkGoal {
  if (plan.kind === 'timed') return { seconds: target.seconds ?? plan.durationSeconds }
  return { reps: target.goalReps ?? target.minReps ?? plan.minReps,
    ...('baseWeight' in plan ? { weight: target.weight ?? plan.baseWeight } : {}) }
}

export function confirmedWorkGoal(plan: Prescription, actual?: SetActual): WorkGoal | undefined {
  if (!actual) return
  if (plan.kind === 'timed') return actual.seconds !== undefined && Number.isFinite(actual.seconds) && actual.seconds > 0
    ? { seconds: actual.seconds } : undefined
  if (actual.reps === undefined || !Number.isInteger(actual.reps) || actual.reps < 1) return
  if (!('baseWeight' in plan)) return { reps: actual.reps }
  const weight = actual.weight
  if (weight !== undefined && Number.isFinite(weight) && weight >= 0 && weight <= 2000) return { weight, reps: actual.reps }
}

type WorkRow = { goal: WorkGoal; fact: WorkGoal | undefined }

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function proposeWorkGoals(plan: Prescription, rows: WorkRow[], policy: ProgressionPolicy, allowWeightStep: boolean) {
  if (plan.kind === 'timed') {
    const goals = rows.map(({ goal, fact }): WorkGoal => {
      if (fact?.seconds === undefined) return goal
      const step = plan.progression === 'timed' && fact.seconds >= goal.seconds! ? plan.durationStep ?? 0 : 0
      return { seconds: within(Math.floor(fact.seconds) + step, policy.minSeconds, policy.maxSeconds) }
    })
    return { goals, increasedWeight: false, increasedTime: goals.some((goal, index) => goal.seconds! > rows[index]!.goal.seconds!) }
  }

  const weighted = 'baseWeight' in plan
  const linear = plan.progression === 'linear' && weighted
  const manual = plan.progression === 'manual'
  // Changing the number of sets and stepping up in weight are separate decisions.
  const advance = weighted && !manual && allowWeightStep && rows.every(({ goal, fact }) =>
    fact?.reps !== undefined && fact.reps >= (linear ? goal.reps! : plan.maxReps))
  const step = weighted ? plan.weightStep * (plan.kind === 'assisted' ? -1 : 1) : 0
  let increasedWeight = false
  const goals = rows.map(({ goal, fact }): WorkGoal => {
    if (fact?.reps === undefined) return goal
    const met = fact.reps >= goal.reps!
    let weight = fact.weight
    let reps = manual ? fact.reps : linear || !met ? goal.reps! : fact.reps + 1
    if (weight !== undefined && !manual && (advance || fact.reps < plan.minReps)) {
      const stepped = Number((weight + (advance ? step : -step)).toFixed(9))
      const proposed = stepped > 2000 ? weight : Math.max(0, stepped)
      if (advance && !sameWeight(proposed, weight)) {
        increasedWeight = true
        reps = linear ? goal.reps! : plan.minReps
      } else if (!advance) {
        reps = plan.minReps
      }
      weight = proposed
    }
    return { reps: within(reps, plan.minReps, plan.maxReps), ...(weight === undefined ? {} : { weight }) }
  })
  return { goals, increasedWeight, increasedTime: false }
}
