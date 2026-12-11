import { afterEach, describe, expect, it, vi } from 'vitest'
import { shouldRegisterServiceWorker } from './register'

describe('shouldRegisterServiceWorker', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('registers in a normal browser', () => {
    expect(shouldRegisterServiceWorker({ tauri: false })).toBe(true)
  })

  it('skips the Tauri desktop shell', () => {
    expect(shouldRegisterServiceWorker({ tauri: true })).toBe(false)
  })

  // Every registration path (registerPwa and useRegisterSW in the update
  // prompt) relies on the default detection, so it must be pinned too.
  it('detects the Tauri shell from __TAURI_INTERNALS__ by default', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
    expect(shouldRegisterServiceWorker()).toBe(false)
  })

  it('registers by default when __TAURI_INTERNALS__ is absent', () => {
    vi.stubGlobal('window', {})
    expect(shouldRegisterServiceWorker()).toBe(true)
  })
})
