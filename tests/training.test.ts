import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { parseBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { isDate, monthGrid, moveMonth } from '../src/domain/dates'
import { cycleProgress, cycleWeeks, parseLoad, parsePlan } from '../src/domain/training'
import { plan, profile } from './training-fixtures'

const trainingCycle = { ...plan, id: 'sample', overrides: {} }

describe('Календарные даты и периодизация', () => {
  it('повторяет тяжёлую, среднюю, тяжёлую и лёгкую недели по порядку', () => {
    expect(cycleWeeks(trainingCycle).map((week) => week.type))
      .toEqual(['heavy', 'medium', 'heavy', 'light', 'heavy', 'medium'])
  })

  it('обрезает первую и последнюю недели по фактическим датам', () => {
    const weeks = cycleWeeks(trainingCycle)
    expect(weeks[0]).toMatchObject({ monday: '2024-02-26', start: '2024-02-28', end: '2024-03-03' })
    expect(weeks.at(-1)).toMatchObject({ monday: '2024-04-01', start: '2024-04-01', end: '2024-04-02' })
    expect(cycleWeeks({ ...trainingCycle, end: plan.start })).toEqual([
      { monday: '2024-02-26', start: plan.start, end: plan.start, number: 1, type: 'heavy', manual: false },
    ])
  })

  it('переключает месяцы и годы через границу декабря', () => {
    expect(moveMonth('2024-12', 1)).toBe('2025-01')
    expect(moveMonth('2025-01', -1)).toBe('2024-12')
    expect(moveMonth('2024-02', 12)).toBe('2025-02')
    expect(monthGrid('2025-01')[0]).toBe('2024-12-30')
    expect(monthGrid('2025-01').at(-1)).toBe('2025-02-02')
  })

  it('учитывает 29 февраля по григорианскому календарю', () => {
    expect(isDate('2024-02-29')).toBe(true)
    expect(isDate('2025-02-29')).toBe(false)
    expect(isDate('2000-02-29')).toBe(true)
    expect(isDate('2100-02-29')).toBe(false)
    expect(monthGrid('2024-02').filter((day) => day.startsWith('2024-02'))).toHaveLength(29)
    expect(monthGrid('2025-02').filter((day) => day.startsWith('2025-02'))).toHaveLength(28)
  })

  it.each([['2024-02-30', '2024-03-02'], ['2024-04-04', '2024-04-03'], ['2024-02-12', '2035-02-12']])
  ('отклоняет диапазон %s — %s', (start, end) => {
    expect(() => parsePlan({ ...plan, start, end })).toThrow()
  })

  it('считает прогресс до начала, в последний день и после окончания', () => {
    expect(cycleProgress(trainingCycle, '2024-02-27')).toEqual({
      total: 35, elapsed: 0, remaining: 35, percent: 0, week: undefined,
    })
    expect(cycleProgress(trainingCycle, '2024-04-02')).toEqual({
      total: 35, elapsed: 34, remaining: 1, percent: 97, week: 6,
    })
    expect(cycleProgress(trainingCycle, '2024-04-03')).toEqual({
      total: 35, elapsed: 35, remaining: 0, percent: 100, week: undefined,
    })
  })

  it('принимает доли и границы коэффициентов, а также RIR 0', () => {
    const load = { weightFactor: 0.1, setFactor: 3, rir: 0 }
    expect(parseLoad(load)).toEqual(load)
  })

  it.each([
    { weightFactor: 0, setFactor: 1, rir: 2 },
    { weightFactor: 1, setFactor: 3.001, rir: 2 },
    { weightFactor: Infinity, setFactor: 1, rir: 2 },
    { weightFactor: 1, setFactor: 1, rir: 2.5 },
    { weightFactor: 1, setFactor: 1, rir: -1 },
    { weightFactor: 1, setFactor: 1, rir: 11 },
  ])('отклоняет недопустимую нагрузку %j', (load) => {
    expect(() => parseLoad(load)).toThrow()
  })
})

describe('Хранение циклов и профиля', () => {
  const db = new AtlasDatabase('atlas-cycle-tests')
  const repository = new AtlasRepository(db)
  afterEach(async () => {
    await repository.clearUserData()
    db.close({ disableAutoOpen: false })
  })

  it('сохраняет правки при смене последовательности и длительности', async () => {
    const original = await repository.saveCycle({ ...plan, weekMode:'calendar' })
    await repository.setWeekType(original.id, '2024-03-04', 'light')
    await repository.setWeekType(original.id, '2024-03-25', 'medium')
    const short = await repository.saveCycle({ ...plan, start: '2024-03-03', end: '2024-03-10', sequence: ['heavy'] }, original.id)
    expect(cycleWeeks(short)).toHaveLength(2)
    expect(cycleWeeks(short)[1]).toMatchObject({ type: 'light', manual: true })
    const expanded = await repository.saveCycle({ ...plan, start: '2024-03-04', sequence: ['heavy'] }, original.id)
    expect(cycleWeeks(expanded)[0]).toMatchObject({ type: 'light', manual: true })
    expect(cycleWeeks(expanded).find((week) => week.monday === '2024-03-25')).toMatchObject({ type: 'medium', manual: true })
    await repository.setWeekType(original.id, '2024-03-04', undefined)
    const [restored] = await repository.getCycles()
    expect(restored && cycleWeeks(restored)[0]).toMatchObject({ type: 'heavy', manual: false })
  })

  it('выгружает и восстанавливает профиль, циклы, недели и ручные типы', async () => {
    await repository.saveTheme('dark')
    await repository.saveProfile(profile)
    const cycle = await repository.saveCycle({ ...plan, weekMode:'calendar' })
    await repository.setWeekType(cycle.id, '2024-03-04', 'heavy')
    const exported = parseBackup(JSON.stringify(await repository.exportBackup()))
    expect(exported.version).toBe(2)
    expect(exported.data.cycles?.[0]?.weeks[1]).toMatchObject({ type: 'heavy', manual: true })
    await repository.clearUserData()
    await repository.importBackup(exported)
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'dark' })
    await expect(repository.getProfile()).resolves.toEqual(profile)
    const [restored] = await repository.getCycles()
    expect(restored).toMatchObject({ ...plan, id: cycle.id, overrides: { '2024-03-04': 'heavy' } })
    expect(restored && cycleWeeks(restored)).toEqual(exported.data.cycles?.[0]?.weeks)
    await repository.deleteCycle(cycle.id)
    await expect(repository.getCycles()).resolves.toEqual([])
  })

  it('отклоняет копию с противоречивыми неделями до замены данных', async () => {
    await repository.saveProfile(profile)
    await repository.saveCycle({ ...plan, weekMode:'calendar' })
    const backup = await repository.exportBackup()
    const week = backup.data.cycles?.[0]?.weeks[0]
    if (!week) throw new Error('Первая неделя отсутствует')
    week.type = 'light'
    await expect(repository.importBackup(backup)).rejects.toThrow('некорректный профиль, цикл или тренировочные недели')
    await expect(repository.getProfile()).resolves.toEqual(profile)
    await expect(repository.getRecoveryBackup()).resolves.toBeUndefined()
  })

  it('обновляет базу Dexie 0.2.0 и принимает её JSON и копию восстановления', async () => {
    const oldDb = new Dexie('atlas-schema-v2')
    const oldBackup = {
      format: 'atlas-backup', version: 1, exportedAt: '2026-11-27T00:00:00.000Z',
      data: { settings: { theme: 'light' } },
    }
    oldDb.version(1).stores({ settings: 'key' })
    oldDb.version(2).stores({ recovery: 'key' })
    try {
      await oldDb.table('settings').put({ key: 'theme', value: 'dark' })
      await oldDb.table('recovery').put({ key: 'before-import', backup: oldBackup })
    } finally {
      oldDb.close()
    }

    const upgraded = new AtlasDatabase(oldDb.name)
    const next = new AtlasRepository(upgraded)
    try {
      await expect(next.getSettings()).resolves.toEqual({ theme: 'dark' })
      await expect(next.getRecoveryBackup()).resolves.toEqual(oldBackup)
      await next.saveProfile(profile)
      await next.saveCycle({ ...plan, weekMode:'calendar' })
      await next.importBackup(oldBackup)
      await expect(next.getSettings()).resolves.toEqual({ theme: 'light' })
      await expect(next.getProfile()).resolves.toBeUndefined()
      await expect(next.getCycles()).resolves.toEqual([])
      await expect(next.getRecoveryBackup()).resolves.toMatchObject({ version: 2, data: { profile } })
    } finally {
      await upgraded.delete()
    }
  })
})
