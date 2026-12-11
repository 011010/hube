import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'

// eslint-disable-next-line react-refresh/only-export-components -- hook intentionally co-located with the indicator that consumes it
export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  return isOnline
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus()
  if (isOnline) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 border-b border-border bg-surface-elevated px-4 py-1.5 text-xs text-text-secondary"
    >
      <WifiOff size={13} className="shrink-0" />
      <span>Offline · changes are saved locally</span>
    </div>
  )
}
