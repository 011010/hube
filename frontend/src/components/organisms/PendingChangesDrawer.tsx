import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Badge } from '../atoms/Badge'
import { Button } from '../atoms/Button'
import { IconButton } from '../atoms/IconButton'
import { removeEntry, rekeyEntry, type QueueEntry } from '../../offline/queue'
import { useOfflineQueue } from '../../hooks/useOfflineQueue'

interface PendingChangesDrawerProps {
  open: boolean
  onClose: () => void
}

const STATE_VARIANTS: Record<QueueEntry['state'], 'warning' | 'danger'> = {
  pending: 'warning',
  conflict: 'danger',
  failed: 'danger',
}

function formatAge(createdAt: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(createdAt))
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export function PendingChangesDrawer({ open, onClose }: PendingChangesDrawerProps) {
  const { entries } = useOfflineQueue()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!open) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [open, onClose])

  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [open])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Pending changes"
        className="absolute inset-y-0 right-0 flex w-full max-w-sm flex-col border-l border-border bg-surface-base shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-base font-semibold text-text-primary">Pending changes</h2>
          <IconButton icon={<X size={16} />} aria-label="Close pending changes" onClick={onClose} />
        </div>

        {entries.length === 0 ? (
          <p className="px-4 py-6 text-sm text-text-muted">No pending changes.</p>
        ) : (
          <ul className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
            {entries.map(entry => (
              <li
                key={entry.id}
                className="space-y-2 rounded-lg border border-border bg-surface-elevated p-3"
              >
                <div className="flex items-center gap-2">
                  <Badge label={entry.method} />
                  <Badge label={entry.state} variant={STATE_VARIANTS[entry.state]} />
                  <span className="ml-auto text-xs text-text-muted">
                    {formatAge(entry.createdAt, now)}
                  </span>
                </div>
                <p className="truncate text-sm text-text-primary" title={entry.url}>
                  {entry.url}
                </p>
                {entry.lastError && <p className="text-xs text-red-300">{entry.lastError}</p>}
                <div className="flex gap-2">
                  {entry.state === 'failed' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void rekeyEntry(entry.id)}
                    >
                      Retry
                    </Button>
                  )}
                  <Button size="sm" variant="danger" onClick={() => void removeEntry(entry.id)}>
                    Discard
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  )
}
