import { expect, test, type Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import type { Exercise } from '../../src/domain/workouts'
import { plank, press, template } from '../session-fixtures'

test.use({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 740 } })

test('ассистент восстанавливает этапы, подходы и отдых и обновляет цели после завершения', async ({ page }) => {
  const start = Date.UTC(2026, 10, 27, 10)
  let offset = 0
  await page.clock.setFixedTime(start)
  async function tick(ms: number) {
    offset += ms
    await page.clock.setFixedTime(start + offset)
  }
  const prescription = { kind: 'bodyweight' as const, workSets: 4, warmupSets: 0, minReps: 8, maxReps: 12,
    secondsPerRep: 3, restSeconds: 20, rir: 2, progression: 'double' as const }
  const pullups = { ...press, name: 'Подтягивания', prescription }
  const program = { ...template, items: [{ id: 'position', exerciseId: pullups.id, prescription }],
    stages: { warmup: [{ id: 'prep', name: 'Плечи', kind: 'check' as const }], cardio: { name: 'Дорожка', seconds: 60 } } }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: { theme: 'dark' }, exercises: [pullups], templates: [program] }))),
  })
  await page.getByRole('dialog', { name: 'Заменить данные?' }).getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const saved = () => expect(guide.getByRole('status')).toHaveText('Сохранено')
  await page.getByText('Как выполнять', { exact: true }).click()
  const help = page.locator('.training-help')
  await expect(help.getByText('Плечи', { exact: true })).toBeVisible()
  await expect(help).not.toContainText(/Отдых|Запас/)
  await guide.getByRole('button', { name: 'Плечи' }).click()
  await tick(6000)
  await guide.getByRole('button', { name: 'Закончить разминку' }).click()
  await saved()
  await page.reload()
  await expect(guide.getByRole('heading', { name: 'Разминка завершена' })).toBeVisible()
  await guide.getByRole('button', { name: 'Начать силовую тренировку' }).click()
  const sets = guide.getByRole('list', { name: 'Подходы', exact: true })
  await expect(sets.getByRole('listitem')).toHaveCount(4)
  await expect(sets.locator('[aria-current="step"]')).toHaveAttribute('aria-label', 'Рабочий подход 1, запланирован')
  await expect(sets.locator('[data-kind="warmup"]')).toHaveCount(0)
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 740 })
    const primary = guide.getByRole('button', { name: 'Начать подход' })
    await expect(primary).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    const bounds = await primary.boundingBox()
    expect(bounds!.y + bounds!.height).toBeLessThan(740)
  }
  await page.setViewportSize({ width: 320, height: 740 })

  for (const [index, reps] of [10, 9, 8, 8].entries()) {
    await guide.getByRole('button', { name: 'Начать подход' }).click()
    await tick(2000)
    if (index === 0) {
      await saved()
      await page.reload()
    }
    await guide.getByRole('button', { name: 'Закончить подход' }).click()
    await guide.getByRole('button', { name: reps + ' повторений', exact: true }).click()
    if (index === 0) {
      await expect(guide.getByText(/^Отдых перед подходом/)).toBeVisible()
      const goal = guide.getByRole('button', { name: 'Изменить: Цель по повторениям' })
      await expect(goal).toBeVisible()
      await goal.click()
      const exact = guide.getByRole('spinbutton', { name: 'Точное значение: Цель по повторениям' })
      await exact.fill('9')
      await guide.getByRole('button', { name: 'Отмена', exact: true }).click()
      await expect(goal).toContainText('8 повт.')
      await expect(guide.locator('.guide-content > .guide-hero strong')).toHaveText('0:20')

      const controls = guide.getByRole('region', { name: 'Таймер отдыха' })
      const buttons = await Promise.all(['−30 с', 'Пауза отдыха', '+30 с'].map(name =>
        controls.getByRole('button', { name, exact: true }).boundingBox()))
      expect(buttons[0]!.x + buttons[0]!.width).toBeLessThan(buttons[1]!.x)
      expect(buttons[1]!.x + buttons[1]!.width).toBeLessThan(buttons[2]!.x)
      expect(buttons[2]!.x + buttons[2]!.width).toBeLessThan(320)
      for (const name of ['−30 с', 'Пауза отдыха', '+30 с', 'Пропустить отдых']) {
        const button = controls.getByRole('button', { name, exact: true })
        const offset = await button.evaluate((element) => {
          const range = document.createRange()
          range.selectNodeContents(element)
          const button = element.getBoundingClientRect()
          const text = range.getBoundingClientRect()
          return Math.abs(button.left + button.width / 2 - (text.left + text.width / 2))
        })
        expect(offset).toBeLessThan(1)
      }
      await guide.getByRole('button', { name: 'Предыдущий подход' }).click()
      const editor = guide.getByRole('region', { name: 'Исправление подхода' })
      await editor.getByLabel('Фактические повторения').fill('11')
      await guide.getByRole('link', { name: 'Свернуть', exact: true }).click()
      await page.getByRole('dialog', { name: 'Уйти без сохранения?' }).getByRole('button', { name: 'Отмена' }).click()
      await expect(editor.getByLabel('Фактические повторения')).toHaveValue('11')

      await guide.getByRole('button', { name: 'Управление подходом 2' }).click()
      const discard = page.getByRole('dialog', { name: 'Перейти без сохранения?' })
      await discard.getByRole('button', { name: 'Отмена' }).click()
      await expect(editor.getByLabel('Фактические повторения')).toHaveValue('11')
      await guide.getByRole('button', { name: 'Управление подходом 2' }).click()
      await discard.getByRole('button', { name: 'Не сохранять' }).click()
      await expect(editor).toHaveCount(0)
      await expect(guide.locator('.fact-row')).toContainText('10')
      await guide.getByRole('button', { name: 'Управление подходом 2' }).click()
      await saved()
      await page.reload()
      await tick(21_000)
      await expect(guide.getByText('Отдых завершён. Следующий подход готов.')).toBeVisible()

    } else if (index !== 3) {
      await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
    }
  }
  await expect(guide.getByRole('button', { name: 'Пропустить отдых' })).toHaveCount(0)
  await guide.getByRole('button', { name: 'Завершить упражнение' }).click()
  await expect(guide.getByText('+9,4%', { exact: true })).toBeVisible()
  await expect(guide.locator('.guide-forecast-change')).toContainText('35/32 повт.')
  await expect(guide.getByText('Новый личный рекорд')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await guide.getByRole('button', { name: 'К кардио' }).click()
  await guide.getByRole('button', { name: 'Перейти к кардио' }).click()
  await guide.getByRole('button', { name: 'Начать кардио' }).click()
  await tick(9000)
  await guide.getByRole('button', { name: 'Пауза кардио', exact: true }).click()
  await saved()
  await page.reload()
  await tick(5000)
  await expect(guide.getByText('0:09', { exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Закончить кардио' }).click()
  const summary = page.getByRole('region', { name: 'Итоговый экран ассистента' })
  await expect(summary.getByRole('heading', { name: 'Результаты сохранены' })).toBeVisible()
  await expect(summary.getByText('35', { exact: true })).toBeVisible()
  await page.locator('.result-goal > summary').filter({hasText:'Подтягивания'}).click()
  await expect(page.locator('.result-goal .warmup-details')).toHaveCount(0)
  await expect(page.getByText('Цель обновлена автоматически.')).toBeVisible()
  await page.getByRole('button', { name: 'Отменить автообновление' }).click()
  await page.getByRole('button', { name: 'Отменить обновление', exact: true }).click()
  await expect(page.getByText('Предыдущая цель восстановлена.')).toBeVisible()
})

test('настройки этапов переживают сохранение, копирование и перезагрузку', async ({ page }) => {
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Новый шаблон' }).click()
  await page.getByLabel('Название шаблона').fill('Подготовка')
  await page.getByRole('button', { name: 'Добавить в разминку' }).click()
  await page.getByLabel('Пункт разминки 1').fill('Мобилизация')
  await page.getByLabel('Выполнение').selectOption('timer')
  await page.getByLabel('Время, с', { exact: true }).fill('45')
  await page.getByRole('button', { name: 'Добавить кардио' }).click()
  await page.getByLabel('Активность').fill('Ходьба')
  await page.getByLabel('Время кардио · единица').selectOption('seconds')
  await page.getByLabel('Время кардио, с').fill('300')
  await page.getByLabel('Скорость, км/ч').fill('5.5')
  await page.getByRole('button', { name: 'Сохранить шаблон' }).click()
  const article = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Подготовка', exact: true }) })
  await article.getByRole('button', { name: 'Копировать' }).click()
  await expect(page.getByRole('heading', { name: 'Подготовка (копия)' })).toBeVisible()
  await page.reload()
  await article.getByRole('button', { name: 'Редактировать' }).click()
  await expect(page.getByLabel('Пункт разминки 1')).toHaveValue('Мобилизация')
  await expect(page.getByLabel('Время, с', { exact: true })).toHaveValue('45')
  await expect(page.getByLabel('Скорость, км/ч')).toHaveValue('5.5')
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 740 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})


test('открывает точный ввод цели одним нажатием и хранит её для текущего подхода', async ({ page }) => {
  const prescription = { ...press.prescription, warmupSets: 0, restSeconds: 0 }
  const exercise = { ...press, prescription }
  const program = { ...template, items: [{ id: 'position', exerciseId: exercise.id, prescription }] }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, exercises: [exercise], templates: [program] }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const goal = guide.getByRole('button', { name: 'Изменить: Цель по повторениям' })
  await expect(goal).toHaveText('8 повт.')
  await goal.click()
  const input = guide.getByRole('spinbutton', { name: 'Точное значение: Цель по повторениям' })
  await expect(input).toBeFocused()
  await input.fill('9')
  await input.press('Enter')
  await expect(goal).toHaveText('9 повт.')
  await expect(goal).toBeFocused()
  await expect(guide.getByRole('status')).toHaveText('Сохранено')
  const weight = guide.getByRole('button', { name: 'Изменить фактический вес' })
  await weight.press('Enter')
  await expect(guide.getByLabel(/Фактический вес/)).toBeFocused()
  await guide.getByRole('button', { name: 'Отмена', exact: true }).press('Enter')
  await expect(weight).toBeFocused()
  await page.reload()
  await expect(goal).toHaveText('9 повт.')
  await guide.getByRole('button', { name: 'Начать подход' }).click()
  await guide.getByRole('button', { name: 'Закончить подход' }).click()
  await guide.getByRole('button', { name: '9 повторений', exact: true }).click()
  await expect(goal).toHaveText('8 повт.')
})

async function startSingleExercise(page: Page, exercise: Exercise) {
  const program = { ...template, items: [{ id: 'position', exerciseId: exercise.id, prescription: exercise.prescription }] }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, exercises: [exercise], templates: [program] }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  return page.getByRole('region', { name: 'Тренировочный ассистент' })
}

test('на подтверждении времени одна кнопка предыдущего подхода сохраняет исправление и фокус', async ({ page }) => {
  const start = Date.UTC(2026, 10, 29, 10)
  await page.clock.setFixedTime(start)
  const guide = await startSingleExercise(page, { ...plank, prescription: { ...plank.prescription, restSeconds: 0 } })
  const target = guide.getByRole('button', { name: 'Изменить: Цель по времени' })
  await expect(target).toContainText('30 с')
  await target.click()
  const seconds = guide.getByRole('spinbutton', { name: 'Точное значение: Цель по времени' })
  await seconds.fill('25')
  await seconds.press('Enter')
  await expect(target).toContainText('25 с')

  for (const offset of [5000, 10000]) {
    await guide.getByRole('button', { name: 'Начать подход' }).click()
    await page.clock.setFixedTime(start + offset)
    await guide.getByRole('button', { name: 'Закончить подход' }).click()
    if (offset === 5000) await guide.getByRole('button', { name: /^Сохранить · / }).click()
  }
  const previous = guide.getByRole('button', { name: 'Предыдущий подход' })
  const editor = guide.getByRole('region', { name: 'Исправление подхода' })
  await expect(previous).toHaveCount(1)
  await previous.press('Enter')
  await editor.getByLabel(/Фактическое время/).fill('7')
  await page.keyboard.press('Escape')
  await expect(editor).toBeHidden()
  await expect(previous).toBeFocused()
  await expect(guide.locator('.fact-row strong')).toHaveText('5 с')
  await previous.press('Enter')
  await editor.getByLabel(/Фактическое время/).fill('9')
  await editor.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(previous).toBeFocused()
  await expect(guide.locator('.fact-row strong')).toHaveText('9 с')
})

test('подсказывает вес разминки до старта и позволяет исправить его рядом с ошибкой', async ({ page }) => {
  const guide = await startSingleExercise(page, press)
  const weightButton = guide.getByRole('button', { name: 'Изменить фактический вес' })
  await expect(weightButton).toHaveAccessibleDescription('Укажите разминочный вес перед началом подхода.')
  await guide.getByRole('button', { name: 'Начать подход' }).click()
  await guide.getByRole('button', { name: 'Закончить подход' }).click()
  const reps = guide.getByRole('button', { name: '8 повторений', exact: true })
  await reps.click()
  const alert = guide.getByRole('alert').filter({ hasText: 'Фактический вес' })
  await expect(alert).toBeVisible()
  await alert.locator('..').getByRole('button', { name: 'Изменить фактический вес' }).press('Enter')
  const weight = guide.getByLabel(/Фактический вес ·/)
  await expect(weight).toBeFocused()
  await weight.fill('-1')
  await expect(guide.getByRole('button', { name: 'Сохранить вес' })).toBeDisabled()
  await expect(weight).toBeVisible()
  await weight.fill('0')
  await guide.getByRole('button', { name: 'Сохранить вес' }).click()
  await expect(weightButton).toBeFocused()
  await expect(alert).toBeHidden()
  await reps.click()
  await expect(guide.locator('.fact-row')).toContainText('0 кг')
})
