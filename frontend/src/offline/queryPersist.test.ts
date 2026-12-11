import { describe, expect, it } from 'vitest'
import { shouldDehydrateQuery } from './queryPersist'
import type { Query } from '@tanstack/react-query'

function queryWith(state: { status: string; data?: unknown }): Query {
  return { state: { ...state }, queryKey: ['notes'] } as unknown as Query
}

describe('shouldDehydrateQuery', () => {
  it('persists successful queries', () => {
    expect(shouldDehydrateQuery(queryWith({ status: 'success', data: [] }))).toBe(true)
  })

  it('skips pending and error queries', () => {
    expect(shouldDehydrateQuery(queryWith({ status: 'pending' }))).toBe(false)
    expect(shouldDehydrateQuery(queryWith({ status: 'error' }))).toBe(false)
  })
})
