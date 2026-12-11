export function shouldRegisterServiceWorker(
  env: { tauri?: boolean } = { tauri: '__TAURI_INTERNALS__' in window },
): boolean {
  return !env.tauri
}

export function registerPwa(): void {
  if (shouldRegisterServiceWorker()) {
    import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
  }
}
