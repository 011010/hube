import { afterEach, describe, expect, it, vi } from 'vitest'
import { AxiosError } from 'axios'
import { http, TOKEN_KEY } from '../services/api'
import { idempotencyHeaders, isNetworkError } from './net'

describe('isNetworkError', () => {
  it('is true for an axios error without a response', () => {
    expect(isNetworkError({ isAxiosError: true, response: undefined })).toBe(true)
  })
  it('is false for an HTTP error response', () => {
    expect(isNetworkError({ isAxiosError: true, response: { status: 409 } })).toBe(false)
  })
  it('is false for a plain error', () => {
    expect(isNetworkError(new Error('boom'))).toBe(false)
  })
})

describe('idempotencyHeaders', () => {
  it('sends the key and an optional base version', () => {
    expect(idempotencyHeaders('k1', '2026-12-11T10:00:00.123Z')).toEqual({
      'Idempotency-Key': 'k1',
      'X-Expected-Updated-At': '2026-12-11T10:00:00.123Z',
    })
    expect(idempotencyHeaders('k1')).toEqual({ 'Idempotency-Key': 'k1' })
  })
})

describe('api response interceptor', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('leaves the stored token untouched on a network error', async () => {
    const values = new Map<string, string>([[TOKEN_KEY, 'tok']])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })

    const adapter = () => Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK'))
    await expect(http.get('/tasks', { adapter })).rejects.toBeInstanceOf(AxiosError)

    expect(values.get(TOKEN_KEY)).toBe('tok')
  })
})
