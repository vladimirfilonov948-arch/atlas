import type { SetActual, SetTarget } from './sessions'
import type { Prescription } from './workouts'

export const sameWeight = (left: number | undefined, right: number | undefined) =>
  left === right || (left !== undefined && right !== undefined && Math.abs(left - right) <= 1e-8)

type WeightedPlan = Extract<Prescription, { baseWeight: number }>
type WorkingRow = { id: string; baseline?: SetTarget | undefined; actual?: SetActual | undefined; amount?: number | undefined }

export function workingLoadPattern(plan: WeightedPlan, rows: WorkingRow[]) {
  const fact = rows.filter(row => row.amount !== undefined)
  const weight = fact[0]?.actual?.weight
  const requiredSets = rows.length
  if (weight === undefined || fact.some(row => row.actual?.weight === undefined)) {
    return { pattern: 'incomplete', requiredSets, supportedSets: 0 } as const
  }
  if (fact.every(row => sameWeight(row.actual?.weight, weight))) {
    return { pattern: 'uniform', weight, requiredSets, supportedSets: fact.length, setIds: fact.map(({ id }) => id) } as const
  }
  if (fact.length < requiredSets) return { pattern: 'incomplete', requiredSets, supportedSets: 0 } as const

  // The initial snapshot records a deliberate matrix. A working-weight edit may simply be a transition.
  const targets = fact.map(row => row.baseline)
  if (targets.some(target => target?.weight !== undefined && !sameWeight(target.weight, targets[0]?.weight)) &&
    targets.every((target, index) => sameWeight(target?.weight, fact[index]?.actual?.weight))) {
    return { pattern: 'planned-matrix', requiredSets, supportedSets: requiredSets, setIds: fact.map(({ id }) => id) } as const
  }

  type Block = { start: number; weight: number; setIds: string[] }
  const blocks: Block[] = []
  let previous: Block | undefined
  for (const [index, row] of fact.entries()) {
    const actual = row.actual!
    if (row.amount! < plan.minReps) {
      previous = undefined
      continue
    }
    const current = actual.weight!
    if (previous && sameWeight(previous.weight, current)) previous.setIds.push(row.id)
    else {
      previous = { start: index, weight: current, setIds: [row.id] }
      blocks.push(previous)
    }
  }
  const candidates = blocks.filter(block => block.setIds.length >= 2)
  const block = candidates[0]
  if (!block || candidates.some(other => !sameWeight(other.weight, block.weight))) {
    return { pattern: 'unresolved', requiredSets, supportedSets: 0 } as const
  }
  const leading = fact[0]!.actual!.weight!
  const easierLead = plan.kind === 'assisted' ? leading > block.weight : leading < block.weight
  const supportsNewLevel = block.start === 1 && block.setIds.length === requiredSets - 1 && easierLead
  return { pattern: 'stable-block', weight: block.weight, requiredSets, supportedSets: block.setIds.length,
    setIds: block.setIds, supportsNewLevel } as const
}
