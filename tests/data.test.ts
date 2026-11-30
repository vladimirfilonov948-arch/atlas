import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackup, parseBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository, legacyThemeKey } from '../src/data/repository'

let db: AtlasDatabase
let repository: AtlasRepository
let sequence = 0

beforeEach(() => {
  db = new AtlasDatabase(`atlas-data-test-${++sequence}`)
  repository = new AtlasRepository(db, () => localStorage)
})

afterEach(async () => {
  await db.delete()
})

describe('Хранилище АТЛАСА', () => {
  it('записывает и загружает настройки после переоткрытия базы', async () => {
    await expect(repository.getSettings()).resolves.toEqual({})
    await repository.saveTheme('light')
    db.close()
    db = new AtlasDatabase(db.name)
    repository = new AtlasRepository(db)
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'light' })
  })

  it('переносит настройку 0.1.1 и убирает старый ключ после записи', async () => {
    localStorage.setItem(legacyThemeKey, 'dark')
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'dark' })
    expect(localStorage.getItem(legacyThemeKey)).toBeNull()
    await expect(db.settings.get('theme')).resolves.toEqual({ key: 'theme', value: 'dark' })
  })

  it('сохраняет приоритет темы из IndexedDB над старым ключом', async () => {
    await db.settings.add({ key: 'theme', value: 'light' })
    localStorage.setItem(legacyThemeKey, 'dark')
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'light' })
    expect(localStorage.getItem(legacyThemeKey)).toBeNull()
  })

  it('оставляет старый ключ, если запись при переносе не удалась', async () => {
    localStorage.setItem(legacyThemeKey, 'dark')
    const fail = vi.spyOn(db.settings, 'add').mockRejectedValueOnce(new Error('write failed'))
    try {
      await expect(repository.getSettings()).rejects.toThrow('Не удалось прочитать настройки')
      expect(localStorage.getItem(legacyThemeKey)).toBe('dark')
    } finally {
      fail.mockRestore()
    }
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'dark' })
  })

  it('обновляет схему v1 до актуальной с сохранением записи', async () => {
    const previous = new Dexie(db.name)
    previous.version(1).stores({ settings: 'key' })
    try {
      await previous.table('settings').add({ key: 'theme', value: 'dark' })
    } finally {
      previous.close()
    }
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'dark' })
    expect(db.verno).toBe(11)
    await expect(db.recovery.count()).resolves.toBe(0)
  })

  it('экспортирует версионированный JSON, который проходит обратную проверку', async () => {
    await repository.saveTheme('system')
    const backup = await repository.exportBackup()
    expect(backup).toMatchObject({
      format: 'atlas-backup', version: 1, data: { settings: { theme: 'system' } },
    })
    expect(parseBackup(JSON.stringify(backup))).toEqual(backup)
  })

  it('при импорте заменяет данные и сохраняет предыдущую копию после переоткрытия', async () => {
    await repository.saveTheme('dark')
    await repository.importBackup(createBackup({ settings: { theme: 'light' } }))
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'light' })
    db.close()
    db = new AtlasDatabase(db.name)
    repository = new AtlasRepository(db)
    const recovery = await repository.getRecoveryBackup()
    expect(recovery?.data).toEqual({ settings: { theme: 'dark' } })
    await repository.importBackup(recovery)
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'dark' })
    await expect(repository.getRecoveryBackup()).resolves.toMatchObject({ data: { settings: { theme: 'light' } } })
  })

  it('сериализует два импорта и сохраняет снимок непосредственно предыдущих данных', async () => {
    await repository.saveTheme('light')
    await Promise.all([
      repository.importBackup(createBackup({ settings: { theme: 'dark' } })),
      repository.importBackup(createBackup({ settings: { theme: 'system' } })),
    ])
    const { theme } = await repository.getSettings()
    expect(['dark', 'system']).toContain(theme)
    await expect(repository.getRecoveryBackup()).resolves.toMatchObject({
      data: { settings: { theme: theme === 'dark' ? 'system' : 'dark' } },
    })
  })

  it('при импорте пустой копии удаляет настройку вместо слияния', async () => {
    await repository.saveTheme('dark')
    await repository.importBackup(createBackup({ settings: {} }))
    await expect(repository.getSettings()).resolves.toEqual({})
    await expect(repository.getRecoveryBackup()).resolves.toMatchObject({ data: { settings: { theme: 'dark' } } })
  })

  it('откатывает замену данных и копии при ошибке в середине транзакции', async () => {
    await repository.saveTheme('dark')
    await repository.importBackup(createBackup({ settings: { theme: 'light' } }))
    const recovery = await repository.getRecoveryBackup()
    const fail = vi.spyOn(db.settings, 'add').mockRejectedValueOnce(new Error('quota'))
    try {
      await expect(repository.importBackup(createBackup({ settings: { theme: 'system' } })))
        .rejects.toThrow('Замена записей не выполнена')
    } finally {
      fail.mockRestore()
    }
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'light' })
    await expect(repository.getRecoveryBackup()).resolves.toEqual(recovery)
  })

  it('отклоняет несовместимую копию без изменения записей и снимка', async () => {
    await repository.saveTheme('dark')
    await expect(repository.importBackup({ ...createBackup({ settings: {} }), version: 999 }))
      .rejects.toThrow('Версия формата резервной копии не поддерживается')
    await expect(repository.getSettings()).resolves.toEqual({ theme: 'dark' })
    await expect(repository.getRecoveryBackup()).resolves.toBeUndefined()
  })

  it('полностью удаляет настройки и копию перед импортом', async () => {
    localStorage.setItem(legacyThemeKey, 'dark')
    await repository.importBackup(createBackup({ settings: { theme: 'light' } }))
    await repository.clearUserData()
    expect(localStorage.getItem(legacyThemeKey)).toBeNull()
    await expect(db.settings.count()).resolves.toBe(0)
    await expect(db.recovery.count()).resolves.toBe(0)
    await expect(repository.exportBackup()).resolves.toMatchObject({ data: { settings: {} } })
  })

  it('возвращает ошибку чтения и записи при отказе базы', async () => {
    const cause = new Error('IndexedDB unavailable')
    const read = vi.spyOn(db.settings, 'get').mockRejectedValueOnce(cause)
    const write = vi.spyOn(db.settings, 'put').mockRejectedValueOnce(cause)
    try {
      await expect(repository.getSettings()).rejects.toMatchObject({ message: 'Не удалось прочитать настройки.', cause })
      await expect(repository.saveTheme('dark')).rejects.toMatchObject({ message: 'Не удалось сохранить тему.', cause })
    } finally {
      read.mockRestore()
      write.mockRestore()
    }
  })
})

describe('Проверка резервных копий', () => {
  const reference = createBackup({ settings: {} })

  it.each([
    ['повреждённый JSON', '{"data":'],
    ['посторонний файл', JSON.stringify({ format: 'other' })],
    ['отсутствующие данные', JSON.stringify({ ...reference, data: undefined })],
    ['неверные типы', JSON.stringify({ ...reference, data: { settings: { theme: 12 } } })],
    ['неизвестная настройка', JSON.stringify({ ...reference, data: { settings: { unknown: true } } })],
    ['неизвестная таблица', JSON.stringify({ ...reference, data: { settings: {}, workouts: [] } })],
    ['некорректная дата', JSON.stringify({ ...reference, exportedAt: '2026-02-30T00:00:00.000Z' })],
    ['слишком большой файл', ' '.repeat(16 * 1024 * 1024 + 1)],
  ])('отклоняет %s', (_label, content) => {
    expect(() => parseBackup(content)).toThrow()
  })
})

it('хранит независимые композиции и переносит их через JSON, сохраняя старые версии копий', async () => {
  await repository.saveCardLayout('dashboard', 'desktop', [{ id: 'weight', rank: 0, size: 'L', column: 2, open: true }])
  await repository.saveCardLayout('dashboard', 'mobile', [{ id: 'water', hidden: true }])
  await repository.saveCardLayout('analytics', 'desktop', [{ id: 'profile', open: false }])
  const saved = await repository.exportBackup()
  expect(saved.version).toBe(14)
  await repository.importBackup(createBackup({ settings: { theme: 'dark' } }))
  expect(await repository.getSettings()).toEqual({ theme: 'dark' })
  await repository.importBackup(parseBackup(JSON.stringify(saved)))
  expect((await repository.getSettings()).cardLayouts).toEqual(saved.data.settings.cardLayouts)
  const invalid = structuredClone(saved)
  invalid.data.settings.cardLayouts!.dashboard!.desktop!.push({ id: 'weight' })
  expect(() => parseBackup(JSON.stringify(invalid))).toThrow()
  await repository.saveCardLayout('dashboard', 'desktop', [])
  expect((await repository.getSettings()).cardLayouts?.dashboard).toEqual({ mobile: [{ id: 'water', hidden: true }] })
})
