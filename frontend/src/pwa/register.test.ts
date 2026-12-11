import { describe, expect, it } from 'vitest'
import { shouldRegisterServiceWorker } from './register'

describe('shouldRegisterServiceWorker', () => {
  it('registers in a normal browser', () => {
    expect(shouldRegisterServiceWorker({ tauri: false })).toBe(true)
  })

  it('skips the Tauri desktop shell', () => {
    expect(shouldRegisterServiceWorker({ tauri: true })).toBe(false)
  })
})
