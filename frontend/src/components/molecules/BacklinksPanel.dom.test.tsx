// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Backlink } from '../../types'
import { BacklinksPanel } from './BacklinksPanel'

// The panel only needs the query result; mocking the hook keeps the test off
// the network and out of a QueryClientProvider.
const query = vi.hoisted(() => ({ data: [] as Backlink[] }))

vi.mock('../../hooks/useNotes', () => ({
  useBacklinks: () => ({ data: query.data }),
}))

// React 19's `act` refuses to run without this flag in a test environment.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const backlink = (overrides: Partial<Backlink> = {}): Backlink => ({
  note_id: 'source',
  title: 'Source note',
  snippet: '…see [[Target]] here…',
  resolved: true,
  ...overrides,
})

describe('BacklinksPanel', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  async function render(noteId: string, onOpenNote = vi.fn()) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(<BacklinksPanel noteId={noteId} onOpenNote={onOpenNote} />)
    })
    return onOpenNote
  }

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
    query.data = []
  })

  it('renders nothing while the list is empty', async () => {
    await render('target')

    expect(container!.querySelector('section')).toBeNull()
    expect(container!.textContent).toBe('')
  })

  it('lists links and mentions, then collapses on demand', async () => {
    query.data = [
      backlink(),
      backlink({ note_id: 'mention', title: 'Mention note', resolved: false }),
    ]

    await render('target')

    expect(container!.textContent).toContain('Backlinks (2)')
    expect(container!.textContent).toContain('link')
    expect(container!.textContent).toContain('mention')
    expect(container!.querySelectorAll('li')).toHaveLength(2)

    const toggle = container!.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const listId = toggle.getAttribute('aria-controls')
    expect(listId).toBeTruthy()
    expect(container!.querySelector(`[id="${listId}"]`)).not.toBeNull()

    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(container!.querySelectorAll('li')).toHaveLength(0)
  })

  it('opens the note behind the clicked row', async () => {
    query.data = [backlink({ note_id: 'abc', title: 'ABC' })]
    const onOpenNote = await render('target')

    const row = Array.from(container!.querySelectorAll('button')).find((button) =>
      button.getAttribute('aria-label')?.startsWith('Open ABC'),
    )
    expect(row).toBeDefined()

    await act(async () => {
      row!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(onOpenNote).toHaveBeenCalledWith('abc')
  })
})
