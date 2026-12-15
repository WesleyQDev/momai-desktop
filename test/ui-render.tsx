/**
 * Minimal ReactDOM render helper for jsdom UI tests (no testing-library):
 * renders inside `act`, supports rerender/unmount for race tests.
 */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

export interface RenderedUi {
  container: HTMLDivElement
  rerender: (element: ReactElement) => void
  unmount: () => void
}

export function renderUi(element: ReactElement): RenderedUi {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  act(() => {
    root.render(element)
  })
  return {
    container,
    rerender: (next: ReactElement) => {
      act(() => {
        root.render(next)
      })
    },
    unmount: () => {
      act(() => {
        root.unmount()
      })
      container.remove()
    },
  }
}

export function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

export function findButton(container: ParentNode, ariaLabel: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
  const found = buttons.find((b) => b.getAttribute('aria-label') === ariaLabel)
  if (!found) throw new Error(`button with aria-label "${ariaLabel}" not found`)
  return found
}
