// @vitest-environment jsdom
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  QUEUE_KEY,
  enqueueMutation,
  getQueue,
  updateEntry,
  type QueueEntry,
} from '../../offline/queue'
import { idbStorage } from '../../offline/storage'
import { PendingChangesDrawer } from './PendingChangesDrawer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function findButton(scope: ParentNode, text: string): HTMLButtonElement | null {
  return (
    Array.from(scope.querySelectorAll('button')).find(
      button => button.textContent?.trim() === text,
    ) ?? null
  )
}

function rowFor(container: HTMLElement, url: string): HTMLLIElement {
  return Array.from(container.querySelectorAll('li')).find(row =>
    Array.from(row.querySelectorAll('p')).some(paragraph => paragraph.getAttribute('title') === url),
  ) as HTMLLIElement
}

describe('PendingChangesDrawer', () => {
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

  // The queue persists through IndexedDB and notifies on the next macrotask;
  // one tick inside act is enough to settle both the click and the re-render.
  async function settle() {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
    })
  }

  async function render() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(<PendingChangesDrawer open onClose={vi.fn()} />)
    })
    await settle()
    return container
  }

  async function seed(): Promise<Record<'pending' | 'conflict' | 'failed', QueueEntry>> {
    const pending = await enqueueMutation({
      method: 'PUT',
      url: '/notes/1',
      entityId: '1',
      entityKeys: [['notes'], ['note', '1']],
    })
    const conflict = await enqueueMutation({
      method: 'PUT',
      url: '/notes/2',
      entityId: '2',
      entityKeys: [['notes'], ['note', '2']],
    })
    await updateEntry(conflict.id, {
      state: 'conflict',
      conflict: { id: '2', title: 'Server copy' },
    })
    const failed = await enqueueMutation({
      method: 'POST',
      url: '/notes',
      entityId: '3',
      entityKeys: [['notes']],
    })
    await updateEntry(failed.id, { state: 'failed', lastError: 'HTTP 500' })
    return { pending, conflict, failed }
  }

  it('lists pending, conflicted, and failed entries with their state', async () => {
    await seed()
    const container = await render()

    const text = container.textContent ?? ''
    expect(text).toContain('pending')
    expect(text).toContain('conflict')
    expect(text).toContain('failed')
    expect(text).toContain('/notes/1')
    expect(text).toContain('/notes/2')
    expect(text).toContain('/notes')
    expect(text).toContain('HTTP 500')
  })

  it('retries a failed entry under a fresh id and clears the error', async () => {
    const { failed } = await seed()
    const container = await render()

    await act(async () => {
      findButton(rowFor(container, '/notes'), 'Retry')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })
    await settle()

    const entries = await getQueue()
    expect(entries.some(entry => entry.id === failed.id)).toBe(false)

    const retried = entries.find(entry => entry.entityId === failed.entityId)!
    expect(retried.id).not.toBe(failed.id)
    expect(retried.state).toBe('pending')
    expect(retried.lastError).toBeUndefined()
    expect(retried.attempts).toBe(0)
    expect(retried.method).toBe(failed.method)
    expect(retried.url).toBe(failed.url)
    expect(retried.entityKeys).toEqual(failed.entityKeys)
  })

  it('discards an entry', async () => {
    const { pending } = await seed()
    const container = await render()

    await act(async () => {
      findButton(rowFor(container, '/notes/1'), 'Discard')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true }),
      )
    })
    await settle()

    expect((await getQueue()).some(entry => entry.id === pending.id)).toBe(false)
  })
})
