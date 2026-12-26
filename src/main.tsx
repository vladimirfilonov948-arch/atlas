import './styles/manrope.css'
import '@fontsource/prata/cyrillic-400.css'
import '@fontsource/prata/latin-400.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { appRoutes } from './app/App'
import './styles/app.css'
import './styles/training.css'
import './styles/nutrition.css'
import './styles/programs.css'
import './styles/assistant.css'
import './styles/assistant-session.css'
import './styles/layout.css'
import './styles/assistant-studio.css'
import './styles/control.css'
import { startOffline } from './app/offline'

const root = document.getElementById('root')
if (!root) throw new Error('Отсутствует корневой элемент приложения')

const router = createBrowserRouter(appRoutes, { basename: import.meta.env.BASE_URL })

createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)

if (document.readyState === 'complete') void startOffline()
else window.addEventListener('load', () => void startOffline(), { once: true })
