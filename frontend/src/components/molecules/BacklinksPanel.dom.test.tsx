// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Backlink } from '../../types'
import { BacklinksPanel } from './BacklinksPanel'

// The panel only needs the query result; mocking the hook keeps the test off
// the network and out of a QueryClientProvider. Every call is recorded so the
// test can prove which note the panel asked for.
const query = vi.hoisted(() => ({
  data: [] as Backlink[],
  noteIds: [] as (string | null)[],
}))

vi.mock('../../hooks/useNotes', () => ({
  useBacklinks: (noteId: string | null) => {
    query.noteIds.push(noteId)
    return { data: query.data }
  },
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
    query.noteIds = []
  })

  it('renders nothing while the list is empty and asks for the open note', async () => {
    await render('target')

    expect(query.noteIds).toEqual(['target'])
    expect(container!.querySelector('section')).toBeNull()
    expect(container!.textContent).toBe('')
  })

  it('scopes each badge to its own row', async () => {
    query.data = [
      backlink(),
      backlink({ note_id: 'unresolved', title: 'Other note', resolved: false }),
    ]

    await render('target')

    const rows = Array.from(container!.querySelectorAll('li'))
    expect(rows).toHaveLength(2)

    // The panel header contains the word "Backlinks", so assertions must stay
    // inside the row or an inverted badge would pass unnoticed.
    expect(rows[0].textContent).toContain('Source note')
    expect(rows[0].textContent).toContain('link')
    expect(rows[0].textContent).not.toContain('mention')

    expect(rows[1].textContent).toContain('Other note')
    expect(rows[1].textContent).toContain('mention')
    expect(rows[1].textContent).not.toContain('link')
  })

  it('keeps the list mounted for aria-controls and describes rows with the snippet', async () => {
    query.data = [
      backlink(),
      backlink({ note_id: 'unresolved', title: 'Other note', resolved: false }),
    ]

    await render('target')

    const toggle = container!.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    const list = container!.querySelector<HTMLUListElement>('ul')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-controls')).toBe(list.id)
    expect(list.hidden).toBe(false)

    // The visible title is the accessible name; the snippet is the
    // description, not an aria-label override.
    const rowButton = list.querySelector('li button')!
    expect(rowButton.hasAttribute('aria-label')).toBe(false)
    const describedBy = rowButton.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(container!.querySelector(`[id="${describedBy}"]`)?.textContent).toContain(
      '[[Target]]',
    )

    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(list.hidden).toBe(true)
    // Still mounted: the toggle's aria-controls target must keep resolving.
    expect(list.querySelectorAll('li')).toHaveLength(2)
  })

  it('opens the note behind the clicked row', async () => {
    query.data = [backlink({ note_id: 'abc', title: 'ABC' })]
    const onOpenNote = await render('target')

    const row = container!.querySelector('li button')
    expect(row).not.toBeNull()

    await act(async () => {
      row!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(onOpenNote).toHaveBeenCalledWith('abc')
  })
})
