import { transferableAbortController } from 'node:util'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appRoutes } from '../src/app/App'
import { navigation, settings } from '../src/app/sections'
import { atlasRepository } from '../src/data/repository'

function renderAt(path: string) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] })
  return render(<RouterProvider router={router} />)
}

describe('Каркас АТЛАСА', () => {
  beforeEach(() => {
    // Node's Request expects a signal from the same runtime.
    vi.stubGlobal('AbortController', function NativeAbortController() {
      return transferableAbortController()
    })
    return atlasRepository.clearUserData()
  })

  it.each([...navigation, settings])('открывает маршрут $path', async ({ path, title }) => {
    renderAt(path)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Включить тёмную тему' })).toBeEnabled())
    expect(document.title).toBe(`${title} · АТЛАС`)
  })

  it('показывает запасную страницу и возвращает на главную', async () => {
    renderAt('/unknown')
    expect(screen.getByRole('heading', { name: 'Страница не найдена' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'На главную' }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Ассистент' })).toHaveFocus())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Включить тёмную тему' })).toBeEnabled())
  })

  it('хранит выбранную тему и восстанавливает системный режим', async () => {
    const app = renderAt('/settings')
    const group = screen.getByRole('group', { name: 'Оформление' })
    expect(within(group).getByRole('radio', { name: 'Как в системе' })).toBeChecked()

    const dark = within(group).getByRole('radio', { name: 'Тёмная' })
    await waitFor(() => expect(dark).toBeEnabled())
    fireEvent.click(dark)
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'dark'))
    await expect(atlasRepository.getSettings()).resolves.toEqual({ theme: 'dark' })

    app.unmount()
    renderAt('/settings')
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Тёмная' })).toBeChecked())

    fireEvent.click(screen.getByRole('radio', { name: 'Как в системе' }))
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-theme', 'light'))
    await expect(atlasRepository.getSettings()).resolves.toEqual({ theme: 'system' })
  })
})
