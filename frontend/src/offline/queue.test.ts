import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { idbStorage } from './storage'
import {
  QUEUE_KEY,
  enqueueMutation,
  getQueue,
  removeEntry,
  subscribeQueue,
  updateEntry,
} from './queue'

const base = {
  entityId: 'note-1',
  entityKeys: [['notes']],
  url: '/api/notes/note-1',
}

beforeEach(async () => {
  await idbStorage.removeItem(QUEUE_KEY)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('offline mutation queue', () => {
  it('persists an entry and reloads it', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: { title: 'hello' } })

    vi.resetModules()
    const fresh = await import('./queue')
    const entries = await fresh.getQueue()

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'm1',
      method: 'POST',
      url: '/api/notes/note-1',
      body: { title: 'hello' },
      entityId: 'note-1',
      entityKeys: [['notes']],
      attempts: 0,
      state: 'pending',
    })
    expect(entries[0].createdAt).toEqual(expect.any(String))
  })

  it('coalesces a pending PUT for the same entity, merging the bodies', async () => {
    const first = await enqueueMutation({
      ...base,
      id: 'put-1',
      method: 'PUT',
      body: { title: 'first', status: 'todo' },
      baseUpdatedAt: '2026-01-01T00:00:00.000Z',
    })
    await enqueueMutation({
      ...base,
      id: 'put-2',
      method: 'PUT',
      body: { title: 'second' },
      baseUpdatedAt: '2026-01-02T00:00:00.000Z',
    })

    const entries = await getQueue()

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: first.id,
      method: 'PUT',
      body: { title: 'second', status: 'todo' },
      baseUpdatedAt: '2026-01-01T00:00:00.000Z',
    })
  })

  it('keeps both fields when two coalesced PUTs carry disjoint partial bodies', async () => {
    await enqueueMutation({
      ...base,
      id: 'put-1',
      method: 'PUT',
      body: { status: 'done' },
      baseUpdatedAt: '2026-01-01T00:00:00.000Z',
    })
    const merged = await enqueueMutation({
      ...base,
      id: 'put-2',
      method: 'PUT',
      body: { title: 'renamed' },
      baseUpdatedAt: '2026-01-02T00:00:00.000Z',
    })

    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(merged.body).toEqual({ status: 'done', title: 'renamed' })
    expect(entries[0].body).toEqual({ status: 'done', title: 'renamed' })
  })

  it('merges a PUT into a pending POST for the same entity', async () => {
    await enqueueMutation({
      ...base,
      id: 'post-1',
      method: 'POST',
      url: '/api/notes',
      body: { title: 'draft', content: 'kept' },
    })
    await enqueueMutation({ ...base, id: 'put-1', method: 'PUT', body: { title: 'final' } })

    const entries = await getQueue()

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'post-1',
      method: 'POST',
      url: '/api/notes',
      body: { title: 'final', content: 'kept' },
    })
  })

  it('drops a pending POST and PUT when DELETE is enqueued', async () => {
    await enqueueMutation({ ...base, id: 'post-1', method: 'POST', url: '/api/notes', body: {} })
    await enqueueMutation({ ...base, id: 'put-1', method: 'PUT', body: { title: 'edited' } })

    await enqueueMutation({ ...base, id: 'del-1', method: 'DELETE' })

    expect(await getQueue()).toHaveLength(0)
  })

  it('does not coalesce entries that were already attempted', async () => {
    await enqueueMutation({ ...base, id: 'put-1', method: 'PUT', body: { title: 'first' } })
    await updateEntry('put-1', { attempts: 1 })

    await enqueueMutation({ ...base, id: 'put-2', method: 'PUT', body: { title: 'second' } })

    const entries = await getQueue()
    expect(entries.map(entry => entry.id)).toEqual(['put-1', 'put-2'])
  })

  it('notifies subscribers after each successful write', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeQueue(listener)

    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener.mock.calls[0][0]).toHaveLength(1)

    unsubscribe()
    await enqueueMutation({ ...base, id: 'm2', method: 'POST', body: {} })

    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('rejects when the storage write fails', async () => {
    vi.spyOn(idbStorage, 'setItem').mockRejectedValueOnce(new Error('quota exceeded'))

    await expect(
      enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} }),
    ).rejects.toThrow('quota exceeded')

    expect(await getQueue()).toHaveLength(0)
  })

  it('updates and removes entries by id', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })
    await enqueueMutation({ ...base, id: 'm2', method: 'POST', body: {} })

    await updateEntry('m1', { state: 'failed', lastError: 'boom' })
    await removeEntry('m2')

    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'm1', state: 'failed', lastError: 'boom' })
  })
})
