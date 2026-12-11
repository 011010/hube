// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Note } from '../../types'
import { QUEUE_KEY, enqueueMutation, getQueue, updateEntry } from '../../offline/queue'
import { idbStorage } from '../../offline/storage'
import { NoteEditorPanel } from './NoteEditorPanel'

// The panel asks for global titles and renders a Tiptap editor; neither is
// relevant here, and both are replaced with the smallest observable probes.
vi.mock('../../hooks/useNotes', () => ({
  useNoteTitles: () => ({ data: [] }),
}))

vi.mock('./BlockEditor', () => ({
  BlockEditor: ({ value }: { value: string }) => <div data-testid="blocks">{value}</div>,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SERVER_BLOCKS =
  '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Server body"}]}]}'

const note: Note = {
  id: 'note-1',
  title: 'Local title',
  content: '',
  blocks: '{"type":"doc","content":[]}',
  status: 'draft',
  folder_id: null,
  tags: [],
  properties: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
}

const serverNote: Note = {
  ...note,
  title: 'Server title',
  blocks: SERVER_BLOCKS,
  updated_at: '2026-01-03T00:00:00Z',
}

function findButton(scope: ParentNode, text: string): HTMLButtonElement | null {
  return (
    Array.from(scope.querySelectorAll('button')).find(
      button => button.textContent?.trim() === text,
    ) ?? null
  )
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('NoteEditorPanel conflict resolution', () => {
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

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const onSave = vi.fn()

    await act(async () => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <NoteEditorPanel
            note={note}
            folders={[]}
            saving={false}
            saveError={null}
            onSave={onSave}
            onDelete={vi.fn()}
            onClose={vi.fn()}
          />
        </QueryClientProvider>,
      )
    })
    // Let useOfflineQueue load the persisted conflict before interacting.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
    })

    return { container, queryClient, onSave }
  }

  async function seedConflict() {
    const entry = await enqueueMutation({
      method: 'PUT',
      url: `/notes/${note.id}`,
      body: { title: 'Local edit' },
      entityId: note.id,
      entityKeys: [['notes'], ['note', note.id]],
      baseUpdatedAt: '2026-01-01T00:00:00Z',
    })
    await updateEntry(entry.id, { state: 'conflict', conflict: serverNote })
    return entry
  }

  it('adopts the server copy and drops the pending autosave when resolving with Use server', async () => {
    const entry = await seedConflict()
    const { container, queryClient, onSave } = await render()

    // A local edit starts the debounced autosave.
    const title = container.querySelector<HTMLInputElement>('input[aria-label="Note title"]')!
    await act(async () => {
      setInputValue(title, 'Local edit')
    })
    expect(title.value).toBe('Local edit')

    await act(async () => {
      findButton(container, 'Use server')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })

    expect(title.value).toBe('Server title')
    expect(container.querySelector('[data-testid="blocks"]')?.textContent).toBe(SERVER_BLOCKS)
    expect(queryClient.getQueryData(['note', note.id])).toEqual(serverNote)

    // Past the autosave delay: the cleared timer must not save the local draft.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 900))
    })

    expect(onSave).not.toHaveBeenCalled()
    expect((await getQueue()).some(candidate => candidate.id === entry.id)).toBe(false)
  })

  it('re-queues the conflict under a fresh id with the server base when keeping mine', async () => {
    const entry = await seedConflict()
    const { container } = await render()

    await act(async () => {
      findButton(container, 'Keep mine')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
    })

    const entries = await getQueue()
    expect(entries.some(candidate => candidate.id === entry.id)).toBe(false)

    const next = entries.find(candidate => candidate.entityId === note.id)!
    expect(next.id).not.toBe(entry.id)
    expect(next.state).toBe('pending')
    expect(next.attempts).toBe(0)
    expect(next.conflict).toBeUndefined()
    expect(next.baseUpdatedAt).toBe(serverNote.updated_at)
    expect(next.method).toBe(entry.method)
    expect(next.url).toBe(entry.url)
    expect(next.entityId).toBe(entry.entityId)
    expect(next.entityKeys).toEqual(entry.entityKeys)
    expect(next.body).toEqual(entry.body)
  })
})
