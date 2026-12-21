import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import type { Exercise, WorkoutTemplate } from '../../src/domain/workouts'
import { profile } from '../training-fixtures'

test.use({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 740 } })

const exercise: Exercise = {
  id: 'press', name: 'Отжимания', primaryMuscles: ['chest'], secondaryMuscles: ['triceps'],
  notes: '', archived: false, prescription: {
    kind: 'bodyweight', restSeconds: 60, workSets: 3, warmupSets: 0,
    minReps: 8, maxReps: 12, progression: 'double', rir: 2, secondsPerRep: 3,
  },
}
const other: Exercise = { ...exercise, id: 'squat', name: 'Приседания', primaryMuscles: ['quads'] }
const template: WorkoutTemplate = {
  id: 'upper', name: 'Верх А', category: 'upper', notes: '', warmupSeconds: 0, transitionSeconds: 30,
  items: [{ id: 'first', exerciseId: 'press', prescription: exercise.prescription }],
}

async function seed(page: Page, templates = [template]) {
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, profile, exercises: [exercise, other], templates }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function addExercise(editor: Locator, name: string) {
  const dialog = editor.page().getByRole('dialog', { name: 'Добавить упражнение' })
  await editor.getByRole('button', { name: 'Добавить упражнение' }).click()
  await dialog.getByText('Мои упражнения', { exact: true }).click()
  await dialog.getByRole('button', { name, exact: true }).click()
  await dialog.getByRole('button', { name: 'Настроить выбранные (1)' }).click()
  await editor.getByRole('button', { name: 'Добавить в программу' }).click()
}

test('автосохраняет добавление, параметры, порядок и удаление даже без явной кнопки', async ({ page }) => {
  await seed(page)
  await page.goto('/workouts')
  const card = page.getByRole('article', { name: 'Верх А', exact: true })
  await card.getByRole('button', { name: 'Редактировать' }).click()
  const editor = page.getByRole('region', { name: 'Редактировать шаблон' })
  await addExercise(editor, 'Приседания')
  await expect(editor.getByRole('status')).toHaveText('Сохранено')
  await expect(editor.locator('.template-overview')).toContainText('2 упр.')

  await page.reload()
  await card.getByRole('button', { name: 'Редактировать' }).click()
  await expect(editor.getByRole('listitem')).toHaveCount(2)
  await editor.getByRole('listitem').filter({ hasText: 'Приседания' }).getByRole('button', { name: 'Параметры' }).click()
  await editor.getByLabel('Рабочие подходы', { exact: true }).fill('5')
  await editor.getByRole('button', { name: 'Применить параметры' }).click()
  await expect(editor.locator('.template-overview')).toContainText('8 раб. подх.')
  await editor.locator('.position-more').nth(1).click()
  await editor.getByRole('button', { name: 'Переместить вверх: 2' }).click()
  await expect(editor.getByRole('status')).toHaveText('Сохранено')
  await page.reload()
  await card.getByText('Состав шаблона').click()
  const firstPosition = card.getByRole('listitem').first()
  await expect(firstPosition.locator('.plan-position-tile > span > strong')).toHaveText('1. Приседания')
  await expect(firstPosition.locator('.plan-position-metrics > span').filter({ hasText: 'Подходы' }).locator('b')).toHaveText('5')
  await card.getByRole('button', { name: 'Редактировать' }).click()
  await editor.getByRole('listitem').filter({ hasText: 'Отжимания' }).locator('.position-more').first().click()
  await editor.getByRole('listitem').filter({ hasText: 'Отжимания' }).getByRole('button', { name: 'Убрать' }).click()
  await expect(editor.locator('.template-overview')).toContainText('1 упр.')
  await expect(editor.getByRole('status')).toHaveText('Сохранено')
  await page.reload()
  await card.getByRole('button', { name: 'Редактировать' }).click()
  await expect(editor.getByRole('listitem')).toHaveCount(1)
  await expect(editor.getByRole('listitem').first()).toContainText('Приседания')
})

test('удаляет из нескольких шаблонов и сохраняет остальные упражнения после удаления шаблона', async ({ page }) => {
  await seed(page, [
    template,
    { ...template, id: 'second', name: 'Верх Б', items: [
      ...template.items, { id: 'other', exerciseId: other.id, prescription: other.prescription },
    ] },
  ])
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Упражнения', exact: true }).click()
  const press = page.getByRole('article', { name: 'Отжимания' })
  await press.getByRole('button', { name: 'Удалить', exact: true }).click()
  const exerciseDialog = page.getByRole('dialog', { name: 'Удалить упражнение?' })
  await expect(exerciseDialog.getByRole('listitem')).toHaveText(['Верх А', 'Верх Б'])
  await exerciseDialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(press).toBeVisible()
  await press.getByRole('button', { name: 'Удалить', exact: true }).click()
  await exerciseDialog.getByRole('button', { name: 'Удалить из библиотеки и шаблонов' }).click()
  await expect(press).toHaveCount(0)

  await page.getByRole('button', { name: 'Программы', exact: true }).click()
  const first = page.getByRole('article', { name: 'Верх А', exact: true })
  const second = page.getByRole('article', { name: 'Верх Б', exact: true })
  await expect(first).toContainText('Упражнений: 0')
  await expect(second).toContainText('Упражнений: 1')
  await second.getByRole('button', { name: 'Удалить', exact: true }).click()
  const deleteDialog = page.getByRole('dialog', { name: 'Удалить тренировочный шаблон?' })
  await deleteDialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(second).toBeVisible()
  await second.getByRole('button', { name: 'Удалить', exact: true }).click()
  await deleteDialog.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(page.getByText('Шаблон удалён.')).toBeVisible()
  await page.reload()
  await expect(first).toBeVisible()
  await expect(second).toHaveCount(0)
  await page.getByRole('button', { name: 'Упражнения', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Приседания' })).toBeVisible()
  await expect(press).toHaveCount(0)
})

test('не теряет форму после ошибки записи и предохраняет черновик при навигации', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof original>) {
      if (this.name === 'templates' && sessionStorage.getItem('fail-template') === 'yes') {
        throw new DOMException('Имитация ошибки диска', 'QuotaExceededError')
      }
      return original.apply(this, args)
    }
  })
  await seed(page)
  await page.goto('/workouts')
  await page.getByRole('article', { name: 'Верх А', exact: true }).getByRole('button', { name: 'Редактировать' }).click()
  const editor = page.getByRole('region', { name: 'Редактировать шаблон' })
  await editor.getByText('Параметры программы',{exact:true}).click()
  await editor.getByLabel('Название шаблона').fill('Исправленный Верх А')
  await page.evaluate(() => sessionStorage.setItem('fail-template', 'yes'))
  await addExercise(editor, 'Приседания')
  await expect(editor.getByRole('status')).toHaveText('Ошибка сохранения')
  await expect(editor.getByRole('alert')).toContainText('Не удалось сохранить состав')
  await expect(editor.getByRole('listitem')).toHaveCount(2)
  await expect(editor.getByLabel('Название шаблона')).toHaveValue('Исправленный Верх А')

  const discard = page.getByRole('dialog', { name: 'Уйти без сохранения?' })
  await page.getByRole('button', { name: 'Упражнения', exact: true }).click()
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: 'Отмена' }).click()
  await page.getByRole('link', { name: 'Календарь' }).click()
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: 'Отмена' }).click()
  await expect(editor.getByRole('listitem')).toHaveCount(2)

  await page.evaluate(() => sessionStorage.removeItem('fail-template'))
  await editor.getByRole('button', { name: 'Сохранить шаблон' }).click()
  const saved = page.getByRole('article', { name: 'Исправленный Верх А', exact: true })
  await expect(saved).toContainText('Упражнений: 2')

  await page.getByRole('button', { name: 'Новый шаблон' }).click()
  const newEditor = page.getByRole('region', { name: 'Новый шаблон' })
  await newEditor.getByLabel('Название шаблона').fill('Несохранённый')
  await addExercise(newEditor, 'Отжимания')
  await expect(newEditor.getByRole('status')).toHaveText('Есть несохранённые изменения')
  await page.getByRole('link', { name: 'Календарь' }).click()
  await discard.getByRole('button', { name: 'Уйти без сохранения' }).click()
  await expect(page.getByRole('heading', { name: 'Календарь', exact: true })).toBeVisible()
  await page.goto('/workouts')
  await expect(saved).toBeVisible()
  await expect(page.getByRole('article', { name: 'Несохранённый' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('сброс профиля сохраняется после перезагрузки и не затрагивает шаблон', async ({ page }) => {
  await seed(page)
  const athlete = page.getByRole('region', { name: 'Профиль спортсмена' })
  await expect(athlete.getByLabel('Имя', { exact: true })).toHaveValue(profile.name)
  await athlete.getByRole('button', { name: 'Сбросить профиль' }).click()
  const dialog = page.getByRole('dialog', { name: 'Сбросить профиль?' })
  await dialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(athlete.getByLabel('Имя', { exact: true })).toHaveValue(profile.name)
  await athlete.getByRole('button', { name: 'Сбросить профиль' }).click()
  await dialog.getByRole('button', { name: 'Сбросить профиль' }).click()
  await expect(athlete.getByText('Профиль сброшен.')).toBeVisible()
  await page.reload()
  await expect(athlete.getByLabel('Имя', { exact: true })).toHaveValue('')
  await page.goto('/workouts')
  await expect(page.getByRole('article', { name: 'Верх А', exact: true })).toBeVisible()
})

test('двойная отправка формы создаёт только один шаблон', async ({ page }) => {
  await seed(page, [])
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Новый шаблон' }).click()
  const editor = page.getByRole('region', { name: 'Новый шаблон' })
  await editor.getByLabel('Название шаблона').fill('Двойное нажатие')
  await addExercise(editor, 'Отжимания')
  await addExercise(editor, 'Приседания')
  await editor.locator('form').evaluate((form) => {
    for (let index = 0; index < 2; index += 1) {
      form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    }
  })
  await expect(page.getByText('Шаблон сохранён.')).toBeVisible()
  await page.reload()
  const card = page.getByRole('article', { name: 'Двойное нажатие' })
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('Упражнений: 2')
})
