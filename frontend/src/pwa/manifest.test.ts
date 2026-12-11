import { describe, expect, it } from 'vitest'
import { pwaManifest } from './manifest'

describe('pwaManifest', () => {
  it('is installable metadata for hube', () => {
    expect(pwaManifest.name).toBe('hube')
    expect(pwaManifest.short_name).toBe('hube')
    expect(pwaManifest.start_url).toBe('/')
    expect(pwaManifest.display).toBe('standalone')
    expect(pwaManifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(pwaManifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('ships 192/512 icons plus a maskable icon', () => {
    const icons = pwaManifest.icons ?? []
    expect(icons.some(i => i.sizes === '192x192')).toBe(true)
    expect(icons.some(i => i.sizes === '512x512')).toBe(true)
    expect(icons.some(i => i.purpose === 'maskable')).toBe(true)
  })
})
