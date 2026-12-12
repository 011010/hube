// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { QueueEntry } from '../../offline/queue'
import { ConflictBanner } from './ConflictBanner'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const entry: QueueEntry = {
  id: 'entry-1',
  createdAt: new Date().toISOString(),
  method: 'PUT',
  url: '/notes/1',
  entityId: '1',
  entityKeys: [['notes'], ['note', '1']],
  attempts: 1,
  state: 'conflict',
  conflict: { id: '1', title: 'Server title', updated_at: '2026-01-01T00:00:00Z' },
}

function findButton(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll('button')).find(
      button => button.textContent?.trim() === text,
    ) ?? null
  )
}

describe('ConflictBanner', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  async function render(overrides: Partial<Parameters<typeof ConflictBanner>[0]> = {}) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const props = {
      entry,
      serverCopy: entry.conflict,
      onKeepMine: vi.fn(),
      onUseServer: vi.fn(),
      ...overrides,
    }
    await act(async () => {
      root!.render(<ConflictBanner {...props} />)
    })
    return { container, ...props }
  }

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
  })

  it('shows the conflict message, a server-copy preview, and both actions', async () => {
    const { container } = await render()

    expect(container.textContent).toContain('This note changed on the server')
    expect(container.textContent).toContain('Server title')
    expect(findButton(container, 'Keep mine')).not.toBeNull()
    expect(findButton(container, 'Use server')).not.toBeNull()
  })

  it('falls back to the entry conflict copy when no server copy is passed', async () => {
    const { container } = await render({ serverCopy: undefined })

    expect(container.textContent).toContain('Server title')
  })

  it('calls the matching action for each button', async () => {
    const { container, onKeepMine, onUseServer } = await render()

    await act(async () => {
      findButton(container, 'Keep mine')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })

    expect(onKeepMine).toHaveBeenCalledTimes(1)
    expect(onUseServer).not.toHaveBeenCalled()

    await act(async () => {
      findButton(container, 'Use server')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })

    expect(onUseServer).toHaveBeenCalledTimes(1)
  })
})
