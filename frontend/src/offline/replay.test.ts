import 'fake-indexeddb/auto'
import { AxiosError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUEUE_KEY, enqueueMutation, getQueue, updateEntry, type QueueEntry } from './queue'
import { idbStorage } from './storage'
import { STALE_AFTER_MS, replayQueue, startReplayLoop } from './replay'

const base = {
  entityId: 'note-1',
  entityKeys: [['notes']],
  url: '/api/notes/note-1',
}

const otherEntity = {
  entityId: 'note-2',
  entityKeys: [['notes', 'note-2']],
  url: '/api/notes/note-2',
}

beforeEach(async () => {
  await idbStorage.removeItem(QUEUE_KEY)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('offline replay', () => {
  it('drains FIFO and calls onAck per entry', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', url: '/api/notes', body: { title: 'a' } })
    await enqueueMutation({ ...otherEntity, id: 'm2', method: 'POST', url: '/api/notes', body: { title: 'b' } })

    const sent: string[] = []
    const acked: string[] = []
    const send = vi.fn(async (entry: QueueEntry) => {
      sent.push(entry.id)
      return { status: 201 }
    })
    const onAck = vi.fn((entry: QueueEntry) => acked.push(entry.id))

    const result = await replayQueue({ send, onAck })

    expect(sent).toEqual(['m1', 'm2'])
    expect(acked).toEqual(['m1', 'm2'])
    expect(result).toEqual({ drained: true })
    expect(await getQueue()).toEqual([])
  })

  it('stops on a network error and keeps the remaining entries', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })
    await enqueueMutation({ ...otherEntity, id: 'm2', method: 'POST', body: {} })

    const send = vi
      .fn()
      .mockResolvedValueOnce({ status: 200 })
      .mockRejectedValueOnce(new AxiosError('Network Error'))

    const result = await replayQueue({ send, onAck: vi.fn() })

    expect(result).toEqual({ drained: false, stoppedBy: 'network' })
    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'm2', state: 'pending', attempts: 1 })
  })

  it('stops on a 401 and leaves the entries pending', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })
    await enqueueMutation({ ...otherEntity, id: 'm2', method: 'POST', body: {} })

    const send = vi.fn().mockResolvedValue({ status: 401 })

    const result = await replayQueue({ send, onAck: vi.fn() })

    expect(result).toEqual({ drained: false })
    expect(send).toHaveBeenCalledTimes(1)
    const entries = await getQueue()
    expect(entries.map(entry => entry.state)).toEqual(['pending', 'pending'])
  })

  it('marks a 409 entry as conflict and skips later entries of the same entity', async () => {
    await enqueueMutation({ ...base, id: 'e1', method: 'POST', url: '/api/notes', body: { title: 'a' } })
    // An attempted entry no longer coalesces, so the second mutation stays queued.
    await updateEntry('e1', { attempts: 1 })
    await enqueueMutation({ ...base, id: 'e2', method: 'PUT', body: { title: 'b' } })
    await enqueueMutation({ ...otherEntity, id: 'e3', method: 'POST', url: '/api/notes', body: { title: 'c' } })

    const sent: string[] = []
    const send = vi.fn(async (entry: QueueEntry) => {
      sent.push(entry.id)
      if (entry.id === 'e1') return { status: 409, data: { current: { title: 'server' } } }
      return { status: 200 }
    })

    const result = await replayQueue({ send, onAck: vi.fn() })

    expect(sent).toEqual(['e1', 'e3'])
    expect(result).toEqual({ drained: false, stoppedBy: 'conflict' })
    const entries = await getQueue()
    expect(entries.find(entry => entry.id === 'e1')).toMatchObject({
      state: 'conflict',
      conflict: { title: 'server' },
    })
    expect(entries.find(entry => entry.id === 'e2')).toMatchObject({ state: 'pending' })
  })

  it('treats a 409 in progress as transient and keeps the entry pending', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })

    const send = vi.fn().mockResolvedValue({ status: 409, data: { error: 'in progress' } })

    const result = await replayQueue({ send, onAck: vi.fn() })

    expect(result).toEqual({ drained: false })
    const entries = await getQueue()
    expect(entries[0]).toMatchObject({ state: 'pending' })
    expect(entries[0].conflict).toBeUndefined()
  })

  it('keeps a DELETE pending when it returns an in-progress 409', async () => {
    await enqueueMutation({ ...base, id: 'd1', method: 'DELETE' })

    const send = vi.fn().mockResolvedValue({ status: 409, data: { error: 'in progress' } })
    const onAck = vi.fn()

    const result = await replayQueue({ send, onAck })

    expect(result).toEqual({ drained: false })
    expect(onAck).not.toHaveBeenCalled()
    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'd1', state: 'pending' })
  })

  it('marks a 4xx validation error as failed and continues with other entities', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })
    await enqueueMutation({ ...otherEntity, id: 'm2', method: 'POST', body: {} })

    const send = vi.fn(async (entry: QueueEntry) =>
      entry.id === 'm1'
        ? { status: 422, data: { error: 'title required' } }
        : { status: 200 },
    )
    const onAck = vi.fn()

    const result = await replayQueue({ send, onAck })

    expect(result).toEqual({ drained: true })
    expect(onAck).toHaveBeenCalledTimes(1)
    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: 'm1',
      state: 'failed',
      lastError: 'title required',
    })
  })

  it('never replays an entry older than 7 days and marks it failed', async () => {
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })
    await updateEntry('m1', { createdAt: '2026-12-01T00:00:00.000Z' })

    const send = vi.fn()
    const now = () => new Date('2026-12-11T00:00:00.000Z')

    const result = await replayQueue({ send, onAck: vi.fn(), now })

    expect(Date.parse('2026-12-11T00:00:00.000Z') - Date.parse('2026-12-01T00:00:00.000Z')).toBeGreaterThan(
      STALE_AFTER_MS,
    )
    expect(send).not.toHaveBeenCalled()
    expect(result).toEqual({ drained: true })
    const entries = await getQueue()
    expect(entries[0]).toMatchObject({ state: 'failed', lastError: 'stale change' })
  })

  it('treats a 404 DELETE as success', async () => {
    await enqueueMutation({ ...base, id: 'd1', method: 'DELETE' })

    const send = vi.fn().mockResolvedValue({ status: 404 })
    const onAck = vi.fn()

    const result = await replayQueue({ send, onAck })

    expect(result).toEqual({ drained: true })
    expect(onAck).toHaveBeenCalledTimes(1)
    expect(await getQueue()).toEqual([])
  })

  it('sends the stored body verbatim so server-side merge semantics are unchanged', async () => {
    const body = { title: 'kept', content: { nested: ['a', 'b'] } }
    await enqueueMutation({ ...base, id: 'm1', method: 'PUT', body })

    const sent: QueueEntry[] = []
    const send = vi.fn(async (entry: QueueEntry) => {
      sent.push(entry)
      return { status: 200 }
    })

    await replayQueue({ send, onAck: vi.fn() })

    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual(body)
  })

  it('does not send the same entry twice when two replays overlap', async () => {
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('navigator', {})
    await enqueueMutation({ ...base, id: 'm1', method: 'POST', body: {} })

    let release!: () => void
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    let ack!: () => void
    const acked = new Promise<void>(resolve => {
      ack = resolve
    })
    const send = vi.fn(async () => {
      await gate
      return { status: 200 }
    })

    const stop = startReplayLoop({ send, onAck: () => ack() })

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(1)

    release()
    await acked
    await vi.waitFor(async () => {
      expect(await getQueue()).toEqual([])
    })
    expect(send).toHaveBeenCalledTimes(1)
    stop()
  })
})
