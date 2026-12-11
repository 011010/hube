import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { idbStorage } from './storage'

describe('idbStorage', () => {
  it('round-trips a value', async () => {
    await idbStorage.setItem('k', 'v')
    expect(await idbStorage.getItem('k')).toBe('v')
  })

  it('returns null for a missing key', async () => {
    expect(await idbStorage.getItem('missing')).toBeNull()
  })

  it('removes a value', async () => {
    await idbStorage.setItem('k2', 'v')
    await idbStorage.removeItem('k2')
    expect(await idbStorage.getItem('k2')).toBeNull()
  })
})
