// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { RouteErrorBoundary } from './RouteErrorBoundary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Boom(): never {
  throw new Error('boom')
}

function TestApp({ fail }: { fail: boolean }) {
  const navigate = useNavigate()
  return (
    <div>
      <button type="button" onClick={() => navigate('/settings')}>
        open settings
      </button>
      <RouteErrorBoundary>
        <Routes>
          <Route path="/" element={fail ? <Boom /> : <p>dashboard</p>} />
          <Route path="/settings" element={<p>settings page</p>} />
        </Routes>
      </RouteErrorBoundary>
    </div>
  )
}

describe('RouteErrorBoundary', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('clears a route error after navigating to another route', async () => {
    // React logs caught render errors in development; the test asserts the
    // fallback handling instead of the console output.
    vi.spyOn(console, 'error').mockImplementation(() => {})

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/']}>
          <TestApp fail />
        </MemoryRouter>,
      )
    })

    expect(container.textContent).toContain('Something went wrong')
    expect(container.textContent).toContain('boom')

    const button = Array.from(container.querySelectorAll('button')).find(
      candidate => candidate.textContent === 'open settings',
    )
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(container.textContent).toContain('settings page')
    expect(container.textContent).not.toContain('Something went wrong')
  })
})
