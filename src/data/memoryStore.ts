import { plannedCatalogExercise } from '../domain/schedule'
import { todayDate } from '../domain/dates'
import { readExerciseMemory } from '../domain/memory'
import type { MemoryCandidate, MemoryChoice, MemoryRequest } from '../domain/memory'
import { baseLoad } from '../domain/progression'
import type { ProgressionChange } from '../domain/progression'
import type { WorkoutTemplate } from '../domain/workouts'
import type { AtlasDatabase } from './database'
import { AtlasDataError } from './model'

export class MemoryStore {
  constructor(private readonly db: AtlasDatabase, private readonly newId: () => string) {}

  get tables() {
    return [this.db.sessions, this.db.exercises, this.db.templates, this.db.progressionStates,
      this.db.progressionRecords, this.db.progressionHistory]
  }

  async read(requests: MemoryRequest[]) {
    const ids = new Set(requests.map(({ exerciseId }) => exerciseId))
    const [sessions, templates, states, records, journal, library] = await Promise.all([
      this.db.sessions.filter(row => row.exercises.some(({ exerciseId }) => ids.has(exerciseId))).toArray(),
      this.db.templates.toArray(), this.db.progressionStates.filter(row => ids.has(row.exerciseId)).toArray(),
      this.db.progressionRecords.filter(row => ids.has(row.exerciseId)).toArray(),
      this.db.progressionHistory.filter(row => ids.has(row.exerciseId)).toArray(), this.db.exercises.bulkGet([...ids]),
    ])
    const stored = library.filter(row => row !== undefined)
    const data = { sessions, templates, states, records, journal, library: [...stored, ...requests.flatMap(request => {
      if (stored.some(row => row.id === request.exerciseId)) return []
      return plannedCatalogExercise(request.exerciseId, request.prescription) ?? []
    })] }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const today = todayDate()
    return requests.map(request => ({ request, view: readExerciseMemory(request, data, today, zone),
      name: data.library.find(row => row.id === request.exerciseId)?.name }))
  }

  async verify(choices: MemoryChoice[]) {
    if (!choices.length) return []
    if (new Set(choices.map(({ request }) => request.key)).size !== choices.length) {
      throw new AtlasDataError('Для одной позиции доступен один выбор MEMORY.')
    }
    const previews = await this.read(choices.map(({ request }) => request))
    return previews.map(({ request, view }, index) => {
      const choice = choices[index]!
      const candidate = view.candidates.find(row => row.id === choice.candidate && row.signature === choice.signature)
      if (!candidate || (candidate.needsEquipmentCheck && !choice.equipmentChecked)) throw new AtlasDataError('Источник MEMORY изменился. Откройте предпросмотр заново.')
      return { request, candidate, replace: choice.replace }
    })
  }

  async record(template: Pick<WorkoutTemplate, 'id' | 'name'>, request: MemoryRequest, candidate: MemoryCandidate,
    scope: NonNullable<ProgressionChange['memory']>['scope'], destinationId: string, positionId: string) {
    const after = baseLoad(candidate.plan, candidate.reps)
    const previous = await this.db.progressionHistory.where('[templateId+positionId]').equals([template.id, positionId])
      .filter(row => row.memory?.scope === scope && row.memory.destinationId === destinationId &&
        row.sessionId === candidate.sessionId && row.memory.sourceExerciseId === candidate.sessionExerciseId &&
        row.memory.candidate === candidate.id && row.memory.evidence === candidate.evidence &&
        JSON.stringify(row.after) === JSON.stringify(after)).first()
    if (previous) return
    const exercise = await this.db.exercises.get(request.exerciseId)
    await this.db.progressionHistory.add({
      id: this.newId(), templateId: template.id, templateName: template.name, positionId,
      exerciseId: request.exerciseId, exerciseName: exercise?.name ?? 'Упражнение', at: Date.now(),
      before: baseLoad(request.prescription), after, sessionId: candidate.sessionId, source: 'manual',
      reason: candidate.mode === 'continue' ? 'Цель продолжена из MEMORY.' : 'Нагрузка адаптирована из MEMORY.',
      memory: { scope, destinationId, evidence: candidate.evidence, candidate: candidate.id, sourceExerciseId: candidate.sessionExerciseId },
    })
  }
}
