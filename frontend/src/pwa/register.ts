export function shouldRegisterServiceWorker(
  env: { tauri?: boolean } = { tauri: '__TAURI_INTERNALS__' in window },
): boolean {
  return !env.tauri
}

interface PwaRegisterModule {
  registerSW: (options: { immediate: boolean }) => void
}

export function registerPwa(
  load: () => Promise<PwaRegisterModule> = () => import('virtual:pwa-register'),
): void {
  if (!shouldRegisterServiceWorker()) return
  load()
    .then(({ registerSW }) => registerSW({ immediate: true }))
    .catch((error) => {
      console.error('PWA registration failed:', error)
    })
}
