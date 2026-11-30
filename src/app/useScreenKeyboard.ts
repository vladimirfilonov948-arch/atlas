import { useEffect } from 'react'

const keyboardInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number'])

function activeEditor(): HTMLElement | null {
  const element = document.activeElement
  if (element instanceof HTMLInputElement && !element.readOnly && keyboardInputTypes.has(element.type)) return element
  if (element instanceof HTMLTextAreaElement && !element.readOnly) return element
  if (element instanceof HTMLElement && element.isContentEditable) return element
  return null
}

export function useScreenKeyboard() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    let frame = 0
    let restingHeight = viewport.height

    const update = () => {
      const editor = activeEditor()
      const unzoomed = Math.abs(viewport.scale - 1) < 0.05
      if (!editor && unzoomed) restingHeight = viewport.height
      const shrinkage = Math.max(window.innerHeight, restingHeight) - viewport.height
      const keyboardOpen = editor !== null && unzoomed && shrinkage > 120
      root.toggleAttribute('data-keyboard-open', keyboardOpen)

      if (keyboardOpen) {
        const bounds = editor.getBoundingClientRect()
        const top = viewport.offsetTop
        const bottom = top + viewport.height
        if (bounds.bottom > bottom - 12 || bounds.top < top + 12) {
          editor.scrollIntoView({ block: 'center', inline: 'nearest' })
        }
      }
    }

    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }

    viewport.addEventListener('resize', schedule)
    window.addEventListener('resize', schedule)
    document.addEventListener('focusin', schedule)
    document.addEventListener('focusout', schedule)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', schedule)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('focusin', schedule)
      document.removeEventListener('focusout', schedule)
      root.removeAttribute('data-keyboard-open')
    }
  }, [])
}
