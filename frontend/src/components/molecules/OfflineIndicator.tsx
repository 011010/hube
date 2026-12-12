import { useEffect, useState } from 'react'
import { AlertTriangle, WifiOff } from 'lucide-react'
import { useOnlineStatus } from '../../offline/net'
import { subscribeStorageFailure } from '../../offline/queryPersist'

export function OfflineIndicator() {
  const isOnline = useOnlineStatus()
  const [storageUnavailable, setStorageUnavailable] = useState(false)

  useEffect(() => subscribeStorageFailure(() => setStorageUnavailable(true)), [])

  if (storageUnavailable) {
    return (
      <div
        role="alert"
        aria-live="polite"
        className="flex items-center justify-center gap-2 border-b border-border bg-surface-elevated px-4 py-1.5 text-xs text-text-secondary"
      >
        <AlertTriangle size={13} className="shrink-0" />
        <span>Offline storage unavailable · changes may not survive a reload</span>
      </div>
    )
  }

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
