import { useEffect, useRef } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { shouldRegisterServiceWorker } from '../../pwa/register'

export function PwaUpdatePrompt() {
  // `useRegisterSW` registers the service worker on mount, so the Tauri guard
  // must run before the hook is ever called.
  if (!shouldRegisterServiceWorker()) return null
  return <PwaUpdatePromptToast />
}

function PwaUpdatePromptToast() {
  const registrationRef = useRef<ServiceWorkerRegistration | undefined>(undefined)
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_swUrl, registration) => {
      registrationRef.current = registration
    },
  })

  useEffect(() => {
    const checkForUpdate = () => {
      if (document.visibilityState === 'visible') {
        registrationRef.current?.update()
      }
    }
    document.addEventListener('visibilitychange', checkForUpdate)
    return () => document.removeEventListener('visibilitychange', checkForUpdate)
  }, [])

  if (!needRefresh) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-surface-elevated px-4 py-3 shadow-lg"
    >
      <RefreshCw size={18} className="shrink-0 text-accent" />
      <span className="flex-1 text-sm text-text-primary">New version available</span>
      <button
        type="button"
        onClick={() => updateServiceWorker(true)}
        className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover"
      >
        Reload
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        className="rounded-md px-2 py-1.5 text-sm text-text-secondary transition-colors hover:text-text-primary"
      >
        Later
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="Dismiss"
        className="text-text-muted transition-colors hover:text-text-primary"
      >
        <X size={14} />
      </button>
    </div>
  )
}
