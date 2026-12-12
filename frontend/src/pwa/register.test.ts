import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerPwa, shouldRegisterServiceWorker } from './register'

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

describe('registerPwa', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('registers the service worker through the loader', async () => {
    vi.stubGlobal('window', {})
    const registerSW = vi.fn()
    registerPwa(() => Promise.resolve({ registerSW }))
    await vi.waitFor(() => expect(registerSW).toHaveBeenCalledWith({ immediate: true }))
  })

  it('logs a failed registration chunk instead of leaving a rejection', async () => {
    vi.stubGlobal('window', {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    registerPwa(() => Promise.reject(new Error('chunk failed')))
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith('PWA registration failed:', expect.any(Error)),
    )
  })

  it('skips loading the chunk in the Tauri shell', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
    const load = vi.fn()
    registerPwa(load)
    expect(load).not.toHaveBeenCalled()
  })
})
