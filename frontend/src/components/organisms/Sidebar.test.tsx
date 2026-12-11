// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QUEUE_KEY, enqueueMutation, updateEntry } from '../../offline/queue'
import { idbStorage } from '../../offline/storage'
import { Sidebar } from './Sidebar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function trigger(container: HTMLElement): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Pending changes'),
    ) ?? null
  )
}

// The Badge is the last span inside the trigger; the label text comes first.
function badgeText(button: HTMLButtonElement): string {
  const spans = button.querySelectorAll('span')
  return spans[spans.length - 1]?.textContent ?? ''
}

describe('Sidebar pending-changes trigger', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  beforeEach(async () => {
    await idbStorage.removeItem(QUEUE_KEY)
  })

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
  })

  async function render() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <Sidebar />
        </MemoryRouter>,
      )
    })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    return container
  }

  async function seed(state: 'conflict' | 'failed') {
    const entry = await enqueueMutation({
      method: 'PUT',
      url: '/notes/1',
      entityId: '1',
      entityKeys: [['notes'], ['note', '1']],
    })
    await updateEntry(
      entry.id,
      state === 'conflict'
        ? { state: 'conflict', conflict: { id: '1', title: 'Server copy' } }
        : { state: 'failed', lastError: 'HTTP 500' },
    )
    return entry
  }

  it('hides the trigger when the queue is empty', async () => {
    const container = await render()

    expect(trigger(container)).toBeNull()
  })

  it('shows a non-zero badge for a single conflict entry', async () => {
    await seed('conflict')
    const container = await render()

    const button = trigger(container)
    expect(button).not.toBeNull()
    expect(badgeText(button!)).toBe('1')
    expect(button!.title).toContain('1 conflicts')
  })

  it('shows the trigger for a failed entry', async () => {
    await seed('failed')
    const container = await render()

    const button = trigger(container)
    expect(button).not.toBeNull()
    expect(badgeText(button!)).toBe('1')
    expect(button!.title).toContain('1 failed')
  })
})
