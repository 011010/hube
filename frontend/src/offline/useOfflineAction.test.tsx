// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { AxiosError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http } from '../services/api'
import { QUEUE_KEY, getQueue } from './queue'
import { idbStorage } from './storage'
import {
  acknowledgeEntry,
  useOfflineAction,
  type OfflineAction,
} from './useOfflineAction'

vi.mock('../services/api', () => ({ http: { request: vi.fn() } }))

// React 19 warns (and skips act batching) unless this flag is set in a test
// environment without a testing library.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Note {
  id: string
  title: string
}

function noteAction(overrides: Partial<OfflineAction<{ title: string }, Note>> = {}) {
  const action: OfflineAction<{ title: string }, Note> = {
    method: 'POST',
    url: () => '/notes',
    body: v => ({ title: v.title }),
    entityKeys: (_v, entityId) => [['notes'], ['note', entityId]],
    itemKey: (_v, entityId) => ['note', entityId],
    optimistic: (v, entityId) => ({ id: entityId, title: v.title }),
    ...overrides,
  }
  return action
}

interface Edit {
  id: string
  data: { title: string }
}

interface CachedNote {
  id: string
  title: string
  updated_at?: string
}

function updateAction(
  overrides: Partial<OfflineAction<Edit, CachedNote>> = {},
): OfflineAction<Edit, CachedNote> {
  return {
    method: 'PUT',
    url: v => `/notes/${v.id}`,
    body: v => v.data,
    entityId: v => v.id,
    entityKeys: (_v, entityId) => [['notes'], ['note', entityId]],
    itemKey: (_v, entityId) => ['note', entityId],
    optimistic: (v, entityId) => ({ id: entityId, title: v.data.title }),
    ...overrides,
  }
}

// react-query schedules its notifications on the macrotask queue, so one more
// act tick is needed for the hook result to reflect the settled mutation.
async function flush() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function renderHook<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  const root = createRoot(container)
  const result = { current: undefined as T }

  function Probe() {
    result.current = hook()
    return null
  }

  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    )
  })

  return {
    result,
    queryClient,
    unmount: () => act(() => root.unmount()),
  }
}

function networkError() {
  return new AxiosError('Network Error')
}

function validationError() {
  const error = new AxiosError('Bad Request')
  Object.assign(error, { response: { status: 400, data: { error: 'invalid' } } })
  return error
}

const request = vi.mocked(http.request)

beforeEach(async () => {
  await idbStorage.removeItem(QUEUE_KEY)
  request.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useOfflineAction', () => {
  it('sends the request first with an idempotency key', async () => {
    request.mockResolvedValue({ status: 200, data: { id: 'server-1', title: 'server' } })
    const { result } = renderHook(() => useOfflineAction(noteAction()))

    await act(async () => {
      await result.current.mutateAsync({ title: 'hello' })
    })
    await flush()

    expect(request).toHaveBeenCalledTimes(1)
    const config = request.mock.calls[0][0] as {
      method: string
      url: string
      data: unknown
      headers: Record<string, string>
    }
    expect(config.method).toBe('POST')
    expect(config.url).toBe('/notes')
    expect(config.data).toMatchObject({ title: 'hello' })
    expect(config.headers['Idempotency-Key']).toEqual(expect.any(String))
    expect(result.current.data).toEqual({ id: 'server-1', title: 'server' })
    expect(await getQueue()).toEqual([])
  })

  it('enqueues and resolves optimistically on a network error', async () => {
    request.mockRejectedValue(networkError())
    const { result } = renderHook(() => useOfflineAction(noteAction()))

    await act(async () => {
      await result.current.mutateAsync({ title: 'offline' })
    })
    await flush()

    const optimistic = result.current.data
    expect(optimistic).toMatchObject({ title: 'offline' })
    expect(optimistic?.id).toEqual(expect.any(String))

    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      method: 'POST',
      url: '/notes',
      entityId: optimistic?.id,
      entityKeys: [['notes'], ['note', optimistic?.id]],
      state: 'pending',
    })
    expect(entries[0].body).toMatchObject({ title: 'offline', id: optimistic?.id })
  })

  it('enqueues and resolves optimistically while the browser is offline', async () => {
    // onlineManager, not navigator.onLine, is what TanStack Query consults. A
    // mutation with the default 'online' network mode would be paused in
    // memory instead of reaching the enqueue path.
    onlineManager.setOnline(false)
    try {
      request.mockRejectedValue(networkError())
      const { result } = renderHook(() => useOfflineAction(noteAction()))

      // Await the mutation so its IndexedDB enqueue and optimistic result are
      // settled before asserting; a single macrotask flush is not enough under
      // CI load and made this test flaky.
      await act(async () => {
        await result.current.mutateAsync({ title: 'offline' })
      })
      await flush()

      expect(result.current.data).toMatchObject({ title: 'offline' })
      const entries = await getQueue()
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ method: 'POST', state: 'pending' })
    } finally {
      onlineManager.setOnline(true)
      // A paused mutation (the regression) resumes now. Let it settle before
      // the next test clears the shared IndexedDB queue.
      await vi.waitFor(async () => {
        expect(await getQueue()).not.toEqual([])
      })
      await idbStorage.removeItem(QUEUE_KEY)
    }
  })

  it('sets the entity cache optimistically and invalidates after the ack', async () => {
    request.mockRejectedValue(networkError())
    const { result, queryClient } = renderHook(() => useOfflineAction(noteAction()))

    await act(async () => {
      await result.current.mutateAsync({ title: 'offline' })
    })
    await flush()

    const optimistic = result.current.data!
    expect(queryClient.getQueryData(['note', optimistic.id])).toEqual(optimistic)

    const [entry] = await getQueue()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    acknowledgeEntry(queryClient, entry, {
      status: 200,
      data: { id: optimistic.id, title: 'server' },
    })

    expect(queryClient.getQueryData(['note', optimistic.id])).toEqual({
      id: optimistic.id,
      title: 'server',
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['notes'] })
  })

  it('patches list caches optimistically on a network error', async () => {
    request.mockRejectedValue(networkError())
    const patchList = vi.fn((list: unknown[]) => [{ id: 'new', title: 'offline' }, ...list])
    const { result, queryClient } = renderHook(() =>
      useOfflineAction(noteAction({ patchList })),
    )
    queryClient.setQueryData(['notes'], [{ id: 'old', title: 'old' }])

    await act(async () => {
      await result.current.mutateAsync({ title: 'offline' })
    })
    await flush()

    expect(patchList).toHaveBeenCalled()
    expect(queryClient.getQueryData(['notes'])).toEqual([
      { id: 'new', title: 'offline' },
      { id: 'old', title: 'old' },
    ])
  })

  it('does not enqueue on a validation error', async () => {
    request.mockRejectedValue(validationError())
    const { result, queryClient } = renderHook(() => useOfflineAction(noteAction()))
    const setQueryData = vi.spyOn(queryClient, 'setQueryData')

    let caught: unknown
    await act(async () => {
      caught = await result.current.mutateAsync({ title: 'bad' }).catch(error => error)
    })
    await flush()

    expect(caught).toBeInstanceOf(AxiosError)
    expect(await getQueue()).toEqual([])
    expect(setQueryData).not.toHaveBeenCalled()
  })

  it('reads the base version from the item cache when the body has none', async () => {
    request.mockResolvedValue({ status: 200, data: { id: 'n1', title: 'server' } })
    const { result, queryClient } = renderHook(() => useOfflineAction(updateAction()))
    queryClient.setQueryData(['note', 'n1'], {
      id: 'n1',
      title: 'cached',
      updated_at: '2026-01-01T00:00:00Z',
    })

    await act(async () => {
      await result.current.mutateAsync({ id: 'n1', data: { title: 'edit' } })
    })
    await flush()

    const config = request.mock.calls[0][0] as { headers: Record<string, string> }
    expect(config.headers['X-Expected-Updated-At']).toBe('2026-01-01T00:00:00Z')
  })

  it('falls back to the list cache when the item cache is empty', async () => {
    request.mockResolvedValue({ status: 200, data: { id: 'n1', title: 'server' } })
    const { result, queryClient } = renderHook(() => useOfflineAction(updateAction()))
    queryClient.setQueryData(['notes'], [
      { id: 'other', title: 'other', updated_at: '2025-12-31T00:00:00Z' },
      { id: 'n1', title: 'cached', updated_at: '2026-02-02T00:00:00Z' },
    ])

    await act(async () => {
      await result.current.mutateAsync({ id: 'n1', data: { title: 'edit' } })
    })
    await flush()

    const config = request.mock.calls[0][0] as { headers: Record<string, string> }
    expect(config.headers['X-Expected-Updated-At']).toBe('2026-02-02T00:00:00Z')
  })

  it('omits the base header when nothing cached carries updated_at', async () => {
    request.mockResolvedValue({ status: 200, data: { id: 'n1', title: 'server' } })
    const { result, queryClient } = renderHook(() => useOfflineAction(updateAction()))
    queryClient.setQueryData(['note', 'n1'], { id: 'n1', title: 'cached' })

    await act(async () => {
      await result.current.mutateAsync({ id: 'n1', data: { title: 'edit' } })
    })
    await flush()

    const config = request.mock.calls[0][0] as { headers: Record<string, string> }
    expect(config.headers).not.toHaveProperty('X-Expected-Updated-At')
  })

  it('stores the resolved base version in a queued edit', async () => {
    request.mockRejectedValue(networkError())
    const { result, queryClient } = renderHook(() => useOfflineAction(updateAction()))
    queryClient.setQueryData(['note', 'n1'], {
      id: 'n1',
      title: 'cached',
      updated_at: '2026-03-03T00:00:00Z',
    })

    await act(async () => {
      await result.current.mutateAsync({ id: 'n1', data: { title: 'edit' } })
    })
    await flush()

    const entries = await getQueue()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      method: 'PUT',
      entityId: 'n1',
      baseUpdatedAt: '2026-03-03T00:00:00Z',
    })
  })
})
