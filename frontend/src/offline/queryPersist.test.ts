import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  queryCacheStorage,
  shouldDehydrateQuery,
  subscribeStorageFailure,
} from './queryPersist'
import { idbStorage } from './storage'
import type { Query } from '@tanstack/react-query'

function queryWith(state: { status: string; data?: unknown }): Query {
  return { state: { ...state }, queryKey: ['notes'] } as unknown as Query
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('shouldDehydrateQuery', () => {
  it('persists successful queries', () => {
    expect(shouldDehydrateQuery(queryWith({ status: 'success', data: [] }))).toBe(true)
  })

  it('skips pending and error queries', () => {
    expect(shouldDehydrateQuery(queryWith({ status: 'pending' }))).toBe(false)
    expect(shouldDehydrateQuery(queryWith({ status: 'error' }))).toBe(false)
  })
})

describe('offline storage failures', () => {
  it('notifies subscribers when the persisted cache write fails', async () => {
    const failure = new Error('quota exceeded')
    vi.spyOn(idbStorage, 'setItem').mockRejectedValueOnce(failure)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const listener = vi.fn()
    const unsubscribe = subscribeStorageFailure(listener)

    await expect(queryCacheStorage.setItem('hube-query-cache', '{}')).rejects.toThrow(
      'quota exceeded',
    )

    expect(listener).toHaveBeenCalledWith(failure)
    unsubscribe()
  })
})
