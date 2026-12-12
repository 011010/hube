import type { ManifestOptions } from 'vite-plugin-pwa'

export const pwaManifest: Partial<ManifestOptions> = {
  name: 'hube',
  short_name: 'hube',
  description: 'Self-hosted personal hub for notes, tasks, projects and more.',
  start_url: '/',
  display: 'standalone',
  theme_color: '#18181b',
  background_color: '#0a0a0a',
  orientation: 'portrait-primary',
  icons: [
    {
      src: 'pwa-192x192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: 'pwa-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: 'maskable-icon-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
    {
      src: 'apple-touch-icon-180x180.png',
      sizes: '180x180',
      type: 'image/png',
      purpose: 'any',
    },
  ],
}
