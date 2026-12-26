import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createBackup } from '../../src/data/backup'
import type { AtlasData } from '../../src/data/model'
import { catalogById } from '../../src/domain/exerciseCatalog'
import { plank, press, template } from '../session-fixtures'

const start = new Date('2026-12-09T12:00:00')
const evidence = process.env.ATLAS_SIMPLICITY_EVIDENCE
const width = Number(process.env.ATLAS_SIMPLICITY_WIDTH ?? 390)
const theme = process.env.ATLAS_SIMPLICITY_THEME === 'light' ? 'light' : 'dark'
const checkWidths = process.env.ATLAS_SIMPLICITY_SWEEP?.split(',').map(Number) ?? []
const onlyScreens = process.env.ATLAS_SIMPLICITY_SCREENS?.split(',')
test.use({ viewport: { width, height: width < 768 ? 844 : 900 }, isMobile: width < 768, hasTouch: width < 1024,
  colorScheme: theme, reducedMotion: 'reduce', actionTimeout: 8000,
  ...(process.env.ATLAS_SIMPLICITY_VIDEO === '1' ? { video: { mode: 'on', size: { width: 390, height: 844 } } } : {}) })

async function capture(page: Page, info: TestInfo, name: string) {
  if (onlyScreens && !onlyScreens.includes(name)) return
  const viewport = page.viewportSize()!
  if (evidence && checkWidths.length) {
    try {
      for (const candidate of checkWidths) {
        await page.setViewportSize({ width: candidate, height: candidate < 768 ? 844 : 900 })
        await captureScreenshot(page, name, join(evidence, candidate + '-' + theme))
      }
    } finally { await page.setViewportSize(viewport) }
    return
  }
  await captureScreenshot(page, name, evidence, info)
}

async function captureScreenshot(page: Page, name: string, directory?: string, info?: TestInfo) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()!.width)
  if (directory) {
    await mkdir(directory, { recursive: true })
    await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled' })
    await writeFile(join(directory, name + '.json'), JSON.stringify(await measureScreen(page), null, 2))
  } else if (info) await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
}

function measureScreen(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('main')!
    const shown = (element: HTMLElement) => element.checkVisibility({ visibilityProperty: true }) &&
      !element.closest('.sr-only, [aria-hidden=true]') && !!element.getBoundingClientRect().width &&
      getComputedStyle(element).clipPath !== 'inset(50%)'
    const pixels = (value: number) => Math.round(value * 10) / 10
    const rectBox = ({ x, y, width, height }: DOMRect) => {
      return { x: pixels(x + scrollX), y: pixels(y + scrollY), width: pixels(width), height: pixels(height) }
    }
    const box = (element: HTMLElement) => rectBox(element.getBoundingClientRect())
    const groups = ['.main-content', '.page-heading', '.starter-shell', '.starter-step-heading', '.starter-step',
      '.starter-actions', '.assistant-first', '.assistant-quick-actions', '.starter-choice-list', '.assistant-day', '.assistant-no-plan',
      '.assistant-layout', '.atlas-workout-card', '.assistant-metrics', '.atlas-plan-preview', '.plan-position-tile',
      '.plan-position-metrics', '.training-layout', '.guide', '.guide-content', '.guide-exercise-top',
      '.guide-exercise-heading', '.live-weight', '.guide-approach', '.set-strip', '.guide-reps',
      '.guide-footer', '.guide-secondary', '.training-side', '.assistant-result-heading', '.guide-forecast',
      '.guide-forecast-panels', '.guide-forecast-card', '.goal-sets', '.rest-controls', '.rest-duration',
      '.guide-stage-item', '.guide-rep-actions', '.live-tools', '.weight-editor', '.set-counters', '.training-order',
      '.assistant-results', '.control-stats', '.goal-pair', '.control-name', '.target-line', '.control-cover', '.goal-save', '.assistant-results > .surface',
      '.assistant-next-goals', '.assistant-next-goals > li', '.assistant-preferences', 'dialog[open]']
    const containers = [...document.querySelectorAll<HTMLElement>(groups.join(','))].filter(shown).map(element => {
      const style = getComputedStyle(element)
      const children = [...element.children].filter((child): child is HTMLElement => child instanceof HTMLElement && shown(child))
      const nodes = children.map(child => ({ element: child, rect: child.getBoundingClientRect() }))
      return {
        group: groups.filter(selector => element.matches(selector)).join(', '),
        ...box(element), rowGap: style.rowGap, columnGap: style.columnGap, padding: style.padding,
        children: nodes.map(({ element: child, rect }, index) => {
          const previous = nodes[index - 1]?.rect
          const sameRow = previous && Math.abs(previous.top - rect.top) <= 1
          return {
            tag: child.tagName.toLowerCase(), text: (child.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 100),
            ...box(child),
            ...(previous ? sameRow ? { gapX: pixels(rect.left - previous.right) } : { gapY: pixels(rect.top - previous.bottom) } : {}),
          }
        }),
      }
    })
    const text: Array<{ text: string; size: number; lineHeight: string; broken: string[]; outside: boolean; lines: ReturnType<typeof rectBox>[] }> = []
    const dialog = document.querySelector<HTMLElement>('dialog[open]')
    const area = dialog ?? root
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      const raw = node.nodeValue
      if (!parent || !raw?.trim() || !shown(parent) || parent.closest('option, script, style')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()]
      if (!rects.length) continue
      const style = getComputedStyle(parent)
      const broken: string[] = []
      for (const word of raw.matchAll(/\p{L}{4,}|\d{2,}(?:[.,]\d+)?/gu)) {
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        if (range.getClientRects().length > 1) broken.push(word[0])
      }
      text.push({ text: raw.trim(), size: parseFloat(style.fontSize), lineHeight: style.lineHeight, broken, lines: rects.map(rectBox),
        outside: rects.some(rect => rect.left < -1 || rect.right > innerWidth + 1) })
    }
    const controls = [...area.querySelectorAll<HTMLElement>('button, a[href], summary, input:not([type=hidden]), select, textarea')]
      .filter(shown).map(element => ({
        label: element.getAttribute('aria-label') ?? (element.innerText?.trim() || (element as HTMLInputElement).labels?.[0]?.innerText) ?? '',
        ...box(element),
        value: element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement ? element.value : undefined,
      }))
    return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      theme: document.documentElement.dataset.theme, containers, text, controls }
  })
}

async function seed(page: Page, data: AtlasData) {
  await page.clock.setFixedTime(start)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'simplicity.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup(data))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные', exact: true }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function weigh(guide: Locator, weight: number, when: 'working' | 'fact' = 'fact', single = true) {
  await guide.getByRole('button', { name: when === 'working' ? 'Изменить рабочий вес' : 'Изменить фактический вес', exact: true }).click()
  await guide.getByLabel(when === 'working' ? /^Рабочий вес ·/ : /^Фактический вес ·/).fill(String(weight))
  const only = guide.getByText('Только для этого подхода', { exact: true })
  if (await only.count() && single) await only.click()
  await guide.getByRole('button', { name: 'Сохранить вес', exact: true }).click()
}

async function repetitions(guide: Locator, reps: number) {
  await guide.getByRole('button', { name: 'Другое', exact: true }).click()
  await guide.getByLabel('Фактические повторения', { exact: true }).fill(String(reps))
  await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
}

async function addCatalogExercise(page: Page, picker: Locator) {
  const source = [...catalogById.values()].find(item => item.stage === 'strength' && item.kind === 'bodyweight')!
  await picker.getByRole('searchbox').fill(source.name)
  await picker.getByRole('button', { name: new RegExp(source.name), exact: false }).first().click()
  await picker.getByRole('button', { name: /Настроить выбранные/ }).click()
  const editor = page.getByRole('dialog', { name: source.name, exact: true })
  await editor.getByRole('button', { name: /Применить/ }).click()
  await expect(editor).toHaveCount(0)
  return source
}

test('SIMPLICITY 01–06 · пустой Ассистент и восстановление пяти шагов', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Подобрать программу' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Выбор тренировки' })).toHaveCount(0)
  await capture(page, info, '01-first')
  await page.getByRole('link', { name: 'Подобрать программу' }).click()
  await page.getByRole('button', { name: /^Набрать мышцы/ }).click()
  await page.getByRole('button', { name: /^Стать сильнее/ }).click()
  await page.getByRole('button', { name: 'Поменять приоритет целей' }).click()
  await capture(page, info, '02-goals')
  if (evidence) {
    await page.getByText('Целевой вес', { exact: true }).click()
    await capture(page, info, '02a-target-weight')
  }
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByLabel('Имя (необязательно)').fill('Марина')
  await page.getByLabel('Возраст').fill('32')
  await page.getByLabel('Рост, см').fill('170')
  await page.getByLabel('Текущий вес, кг').fill('65')
  await capture(page, info, '03-profile')
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await page.getByRole('link', { name: 'Продолжить настройку' }).click()
  await expect(page.getByLabel('Имя (необязательно)')).toHaveValue('Марина')
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByRole('button', { name: /^Продолжающий/ }).click()
  await capture(page, info, '04-experience')
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await capture(page, info, '05-equipment')
  if (evidence) {
    await page.getByText('Доступное оборудование', { exact: true }).click()
    await page.getByText('Изменить расписание', { exact: true }).click()
    await capture(page, info, '05a-equipment-schedule')
  }
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Начать программу', exact: true })).toBeEnabled()
  await capture(page, info, '06-recommendation')
  if (evidence) {
    await page.getByText('Состав программы', { exact: true }).click()
    await capture(page, info, '06a-program-detail')
  }
  await page.getByRole('button', { name: 'Начать программу', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('link', { name: 'Подобрать программу', exact: true })).toHaveCount(0)
})

test('SIMPLICITY 07–25 · полная тренировка, факт, удаление и подтверждение целей', async ({ page, context }, info) => {
  test.setTimeout(checkWidths.length ? 600_000 : 180_000)
  let clock = start.valueOf()
  const tick = async (ms: number) => { clock += ms; await page.clock.setFixedTime(clock) }
  const prescription = { ...press.prescription, kind: 'external' as const, unit: 'kg' as const, weightBasis: 'total' as const,
    baseWeight: 75, weightStep: 2.5, workSets: 4, warmupSets: 1, warmupGoals: [{ weight: 50, reps: 8 }],
    minReps: 8, maxReps: 12, restSeconds: 30, secondsPerRep: 3, rir: 2, progression: 'double' as const }
  const lift = { ...press, name: 'Жим ногами с контролируемой эксцентрической фазой', prescription }
  const timed = { ...plank, prescription: { ...plank.prescription, kind: 'timed' as const, durationSeconds: 30, durationStep: 5,
    progression: 'timed' as const, workSets: 1, warmupSets: 0, restSeconds: 0 } }
  const removable = { ...timed, id: 'temporary', name: 'Планка с высокой опорой' }
  const program = { ...template, name: 'Силовая А', stages: { warmup: [{ id: 'warm', name: 'Разогрев плеч', kind: 'check' as const }],
    cardio: { name: 'Дорожка', seconds: 8 }, cooldown: [{ id: 'cool', name: 'Мягкая заминка', kind: 'timer' as const, amount: 10 }] }, items: [
      { id: 'lift-position', exerciseId: lift.id, role: 'main' as const, prescription },
      { id: 'plank-position', exerciseId: timed.id, role: 'accessory' as const, prescription: timed.prescription },
      { id: 'remove-position', exerciseId: removable.id, role: 'isolation' as const, prescription: removable.prescription },
    ] }
  await seed(page, { settings: { theme }, exercises: [lift, timed, removable], templates: [program], planned: [
    { id: 'today', date: '2026-12-09', templateId: program.id, source: 'manual', manual: true, status: 'planned' },
    { id: 'next', date: '2026-12-10', templateId: program.id, source: 'manual', manual: true, status: 'planned' },
  ] })
  await page.goto('/')
  await page.getByRole('button', { name: 'Состав тренировки' }).click()
  await expect(page.getByText('Основное', { exact: true })).toBeVisible()
  await capture(page, info, '07-scheduled')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const begin = guide.getByRole('button', { name: 'Начать подход', exact: true })
  await guide.getByRole('button', { name: 'Разогрев плеч' }).click()
  await capture(page, info, '08-warmup')
  await tick(5000)
  await guide.getByRole('button', { name: 'Закончить разминку', exact: true }).click()
  await expect(begin).toBeEnabled()
  await capture(page, info, '09-warmup-to-ready')
  await capture(page, info, '10-ready')
  const counts = guide.getByRole('button', { name: 'Количество подходов', exact: true })
  await counts.click()
  await guide.getByRole('button', { name: 'Добавить: Рабочие' }).click()
  await capture(page, info, '11-counts')
  await guide.getByRole('button', { name: 'Отменить', exact: true }).click()
  await counts.click()
  await begin.click()
  await tick(2000)
  await capture(page, info, '12-running')
  await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
  await capture(page, info, '13-entry')
  if (evidence) {
    await guide.getByRole('button', { name: 'Другое', exact: true }).click()
    await capture(page, info, '13a-exact-reps')
    await guide.getByRole('button', { name: 'Вернуться к выбору повторений' }).click()
  }
  await repetitions(guide, 8)
  const rest = guide.getByRole('region', { name: 'Таймер отдыха' })
  await rest.getByRole('button', { name: 'Точная настройка отдыха' }).click()
  await capture(page, info, '14-rest-edit')
  await rest.getByRole('button', { name: 'Отмена', exact: true }).click()
  await rest.getByRole('button', { name: 'Пауза отдыха' }).click()
  if (evidence) await capture(page, info, '14a-rest-paused')
  await rest.getByRole('button', { name: 'Продолжить отдых' }).click()
  await rest.getByRole('button', { name: 'Пропустить отдых' }).click()

  for (const [index, [weight, reps]] of [[75, 10], [75, 11], [80, 10], [85, 8]].entries()) {
    await begin.click()
    if (evidence && index === 0 && (!onlyScreens || onlyScreens.some(name => name === '12a-work' || name === '12b-weight'))) {
      await capture(page, info, '12a-work')
      await guide.getByRole('button', { name: 'Изменить фактический вес', exact: true }).click()
      await capture(page, info, '12b-weight')
      await guide.getByRole('button', { name: 'Отмена', exact: true }).click()
    }
    await weigh(guide, weight!)
    await tick(2500)
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await repetitions(guide, reps!)
    if (index < 3) await rest.getByRole('button', { name: 'Пропустить отдых' }).click()
  }
  const result = guide.getByRole('region', { name: 'Результат упражнения' })
  const target = result.getByRole('button', { name: /^Изменить следующую цель/ })
  await expect(target).toContainText('Следующая цель')
  await target.locator('.goal-numbers').click()
  const goalEditor = page.getByRole('dialog', { name: 'Следующая цель' })
  await expect(goalEditor.getByLabel('Вес · подход 4')).toHaveValue('85')
  await capture(page, info, '15a-editor')
  await goalEditor.getByRole('button', { name: 'Отмена' }).click()
  await capture(page, info, '15-exercise-result')
  await result.getByRole('button', { name: /^Сделано/ }).click()
  await capture(page, info, '15c-set-review')
  await guide.getByRole('button', { name: 'Следующее упражнение · Планка', exact: true }).click()

  const order = guide.locator('.training-order')
  await order.locator('summary').click()
  await order.getByRole('button', { name: 'Переместить · ' + removable.name, exact: true }).click()
  await order.getByRole('button', { name: removable.name + ' раньше', exact: true }).click()
  await capture(page, info, '20-workout-order')
  await order.locator('button.order-title').filter({ hasText: lift.name }).click()
  await result.getByRole('button', { name: /^Сделано/ }).click()
  await result.getByRole('button', { name: /Подход 4/ }).click()
  await expect(guide.getByRole('region', { name: 'Исправление подхода' }).getByLabel('Фактические повторения')).toHaveValue('8')
  if (evidence) await capture(page, info, '15a-correct-fact')
  await guide.getByRole('region', { name: 'Исправление подхода' }).getByRole('button', { name: 'Сохранить результат' }).click()
  await guide.getByRole('button', { name: 'Вернуться к текущему упражнению', exact: true }).click()

  await guide.getByRole('button', { name: 'Изменить план · Планка', exact: true }).click()
  if (evidence) await capture(page, info, '20a-position-editor')
  await page.getByRole('dialog', { name: 'Планка', exact: true }).getByLabel('Рабочих подходов').fill('2')
  await page.getByRole('button', { name: 'Сохранить план упражнения', exact: true }).click()
  await guide.getByRole('button', { name: 'Пауза тренировки', exact: true }).click()
  await expect(guide.getByRole('heading', { name: 'Тренировка на паузе' })).toBeVisible()
  await capture(page, info, '18-pause')
  await guide.getByRole('link', { name: 'Свернуть', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Продолжить тренировку' })).toBeVisible()
  await capture(page, info, '19-collapsed')
  await context.setOffline(true)
  await page.reload()
  if (evidence) await capture(page, info, '19a-offline')
  await page.getByRole('link', { name: 'Продолжить тренировку' }).click()
  await guide.getByRole('button', { name: 'Продолжить тренировку', exact: true }).click()
  await expect(begin).toBeEnabled()
  await context.setOffline(false)

  // Existing position remains editable in the full editor in Workouts.
  for (let index = 0; index < 2; index++) {
    await begin.click()
    await tick(5000)
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await guide.getByRole('button', { name: /^Сохранить ·/ }).click()
  }
  await guide.getByRole('button', { name: 'Следующее упражнение · ' + removable.name, exact: true }).click()
  if (!await guide.locator('.live-more').evaluate(el => (el as HTMLDetailsElement).open)) await guide.locator('.live-more > summary').click()
  await guide.getByRole('button', { name: 'Убрать упражнение из занятия', exact: true }).click()
  if (evidence) await capture(page, info, '20c-remove-confirmation')
  await page.getByRole('dialog', { name: 'Убрать упражнение?' }).getByRole('button', { name: 'Убрать', exact: true }).click()
  await expect(order.getByText(removable.name, { exact: true })).toHaveCount(0)

  if (!await order.locator('summary').evaluate(node => (node.parentElement as HTMLDetailsElement).open)) await order.locator('summary').click()
  await order.getByRole('button', { name: 'Добавить упражнение', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Добавить упражнение' })
  if (evidence) await capture(page, info, '20d-exercise-library')
  const catalog = await addCatalogExercise(page, picker)
  await expect(order.getByText(catalog.name, { exact: true })).toBeVisible()
  if (!await guide.locator('.live-more').evaluate(el => (el as HTMLDetailsElement).open)) await guide.locator('.live-more > summary').click()
  await guide.getByRole('button', { name: 'Убрать упражнение из занятия', exact: true }).click()
  await page.getByRole('dialog', { name: 'Убрать упражнение?' }).getByRole('button', { name: 'Убрать', exact: true }).click()
  await expect(order.getByText(catalog.name, { exact: true })).toHaveCount(0)
  await order.locator('summary').click()
  await order.getByRole('button', { name: 'Добавить упражнение', exact: true }).click()
  await picker.getByRole('button', { name: 'Создать своё упражнение' }).click()
  await picker.getByLabel('Название упражнения').fill('Тяга с изменённой нагрузкой')
  await picker.getByText('Основные группы мышц', { exact: true }).click()
  await picker.locator('input[name=primary][value=lats]').check()
  await picker.getByLabel('Базовый рабочий вес', { exact: true }).fill('13.25')
  await picker.getByLabel('Рабочие подходы', { exact: true }).fill('2')
  if (evidence) await capture(page, info, '20e-custom-exercise')
  await picker.getByRole('button', { name: 'Сохранить упражнение' }).click()
  await expect(guide.getByRole('button', { name: 'Изменить план · Тяга с изменённой нагрузкой' })).toBeVisible()
  await counts.click()
  await guide.getByRole('button', { name: 'Добавить: Рабочие' }).click()
  await counts.click()
  for (const [weight, reps] of [[147.5, 3], [7.25, 21]]) {
    await begin.click()
    await weigh(guide, weight!)
    await tick(3500)
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await repetitions(guide, reps!)
    await rest.getByRole('button', { name: 'Пропустить отдых' }).click()
  }
  if (!await guide.locator('.live-more').evaluate(el => (el as HTMLDetailsElement).open)) await guide.locator('.live-more > summary').click()
  await guide.getByRole('button', { name: 'Завершить упражнение досрочно', exact: true }).click()
  if (evidence) {
    await result.getByRole('button', { name: /^Сделано/ }).click()
    await expect(result).toContainText('147,5')
    await expect(result).toContainText('7,25')
    await capture(page, info, '15b-divergent-loads')
  }
  await guide.getByRole('button', { name: 'К кардио', exact: true }).click()
  await guide.getByRole('button', { name: /^Длительность кардио/ }).click()
  await guide.getByLabel('Длительность кардио, с').fill('9')
  await guide.getByRole('button', { name: 'Сохранить', exact: true }).click()
  if (evidence) await capture(page, info, '21a-cardio-ready')
  await guide.getByRole('button', { name: 'Начать кардио', exact: true }).click()
  await expect(guide.getByRole('button', { name: 'Пауза кардио', exact: true })).toBeVisible()
  await tick(1600)
  await expect(guide.locator('.guide-hero strong')).toHaveText('0:08')
  await capture(page, info, '21-cardio')
  await tick(9200)
  await expect(guide.getByRole('heading', { name: 'Заминка', exact: true })).toBeVisible()
  await capture(page, info, '22-cooldown')
  await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки', exact: true })).toBeVisible()
  const goals = page.locator('.assistant-next-goals')
  await expect(goals).toContainText('75')
  await capture(page, info, '16-summary')
  if (evidence) {
    const time = page.getByRole('button', { name: /^Изменить продолжительность/ })
    await time.click()
    await expect(page.getByLabel('Фактическая продолжительность, мин')).toBeVisible()
    await capture(page, info, '16b-duration-edit')
    await time.click()
  }
  await goals.getByRole('button', { name: /Принять все цели/ }).click()
  await expect(goals.getByRole('status')).toContainText(/сохранен/)
  await page.reload()
  await expect(goals).toContainText('85')
  await page.getByRole('link', { name: 'Вернуться в Ассистент', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'День отдыха', exact: true })).toBeVisible()
  await capture(page, info, '25-rest-day')
  await page.getByRole('button', { name: 'Предыдущая', exact: true }).click()
  await capture(page, info, '23-previous')
  await page.getByRole('button', { name: 'Текущая', exact: true }).click()
  await page.getByRole('button', { name: 'Следующая', exact: true }).click()
  await page.getByRole('button', { name: 'Состав тренировки', exact: true }).click()
  await expect(page.getByText('11/12/11/9 повт.', { exact: true })).toBeVisible()
  await capture(page, info, '24-next')
  if (evidence) {
    await page.goto('/workouts')
    await page.getByRole('button', { name: 'История', exact: true }).click()
    await page.getByRole('link', { name: 'Редактировать результат', exact: true }).click()
    await capture(page, info, '20b-full-editor')
    await page.goto('/settings')
    const manual = page.getByRole('checkbox', { name: 'Подтверждать следующие цели вручную' })
    await expect(page.getByText('Показывать детали плана и подсказки')).toBeVisible()
    await expect(manual).toHaveCount(0)
    await capture(page, info, '26-assistant-settings')
    await page.goto('/workouts?view=history')
    await page.getByRole('link', { name: 'Открыть итоги', exact: true }).click()
    await page.locator('.control-method > summary').click()
    await expect(page.locator('.assistant-results .progression-panel .result-goal').first()).toBeVisible()
    await capture(page, info, '16a-manual-goals')
  }
})

test('SIMPLICITY 17 · свободное занятие без профиля и без шаблона', async ({ page }, info) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Свободная тренировка', exact: true }).click()
  const launch = page.getByRole('dialog', { name: 'Свободная тренировка' })
  await expect(launch.getByRole('combobox')).toHaveCount(0)
  await expect(launch.getByText('Добавляй упражнения по ходу занятия.')).toBeVisible()
  await capture(page, info, '17-free')
  await launch.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  if (evidence) await capture(page, info, '17a-empty-session')
  await guide.getByRole('button', { name: 'Добавить упражнение', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Добавить упражнение' })
  await addCatalogExercise(page, picker)
  await expect(guide.getByRole('button', { name: 'Начать подход', exact: true })).toBeVisible()
})
