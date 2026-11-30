import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'

async function captureDownload(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button, exact: true }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^atlas-.*\.json$/)
  return readFile(await download.path(), 'utf-8')
}

test('экспорт, проверка и отмена импорта, замена и удаление данных', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/settings')
  const html = page.locator('html')
  const management = page.getByRole('region', { name: 'Управление данными' })
  const file = page.getByLabel('Файл резервной копии')
  const recoveryButton = page.getByRole('button', { name: 'Скачать копию перед импортом' })

  await page.getByRole('radio', { name: 'Тёмная' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
  const exported: unknown = JSON.parse(await captureDownload(page, 'Экспорт'))
  expect(exported).toMatchObject({ format: 'atlas-backup', version: 1, data: { settings: { theme: 'dark' } } })

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Импорт', exact: true }).click(),
  ])
  await chooser.setFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{broken') })
  await expect(page.getByRole('alert')).toContainText('Не удалось разобрать JSON')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(html).toHaveAttribute('data-theme', 'dark')

  const valid = {
    name: 'valid.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: { theme: 'light' } }))),
  }
  await file.setInputFiles(valid)
  const importDialog = page.getByRole('dialog', { name: 'Заменить данные?' })
  await expect(importDialog).toBeVisible()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await importDialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(importDialog).toBeHidden()
  await expect(recoveryButton).toHaveCount(0)

  await file.setInputFiles(valid)
  await importDialog.getByRole('button', { name: 'Заменить данные' }).click()
  await expect(management.getByRole('status')).toContainText('Данные импортированы')
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Светлая' })).toBeChecked()
  await expect(recoveryButton).toBeVisible()
  const recovery: unknown = JSON.parse(await captureDownload(page, 'Скачать копию перед импортом'))
  expect(recovery).toMatchObject({ data: { settings: { theme: 'dark' } } })

  const deleteButton = page.getByRole('button', { name: 'Удалить данные' })
  await deleteButton.click()
  const deleteDialog = page.getByRole('dialog', { name: 'Удалить все данные?' })
  await deleteDialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(recoveryButton).toBeVisible()
  await deleteButton.click()
  await deleteDialog.getByRole('button', { name: 'Удалить всё' }).click()
  await expect(management.getByRole('status')).toContainText('Все локальные данные')
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Как в системе' })).toBeEnabled()
  await expect(page.getByRole('radio', { name: 'Как в системе' })).toBeChecked()
  await expect(recoveryButton).toHaveCount(0)
  const afterDelete: unknown = JSON.parse(await captureDownload(page, 'Экспорт'))
  expect(afterDelete).toMatchObject({ data: { settings: {} } })
})

test('переносит выбор темы АТЛАСА 0.1.1 при реальном запуске', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('legacy-seeded')) {
      localStorage.setItem('atlas.theme', 'dark')
      sessionStorage.setItem('legacy-seeded', '1')
    }
  })
  await page.goto('/settings')
  await expect(page.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('atlas.theme'))).toBeNull()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
})

test('показывает ошибку чтения и экспорта при запрете IndexedDB', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = () => { throw new DOMException('IndexedDB unavailable', 'SecurityError') }
  })
  await page.goto('/settings')
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось загрузить настройки' })).toBeVisible()
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Не удалось экспортировать данные' })).toBeVisible()
})
