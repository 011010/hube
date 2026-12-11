import { AlertTriangle } from 'lucide-react'
import { Button } from '../atoms/Button'
import type { QueueEntry } from '../../offline/queue'

interface ConflictBannerProps {
  entry: QueueEntry
  serverCopy: unknown
  onKeepMine: () => void
  onUseServer: () => void
}

const PREVIEW_LENGTH = 120

// The server copy is whatever the backend returned as `current`: usually the
// entity itself, but it can be any JSON. Prefer a human title, then fall back
// to a clipped serialization.
function preview(copy: unknown): string {
  if (typeof copy === 'string') return copy
  if (typeof copy === 'object' && copy !== null) {
    const title = (copy as { title?: unknown }).title
    if (typeof title === 'string' && title.trim()) return title
  }

  const text = JSON.stringify(copy) ?? String(copy)
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH - 1)}…` : text
}

export function ConflictBanner({ entry, serverCopy, onKeepMine, onUseServer }: ConflictBannerProps) {
  const copy = serverCopy ?? entry.conflict

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-amber-700 bg-amber-950/40 px-3 py-2"
    >
      <div className="flex items-center gap-2 text-sm font-medium text-amber-200">
        <AlertTriangle size={16} className="shrink-0" />
        <span>This note changed on the server</span>
      </div>
      {copy !== undefined && (
        <p className="text-xs text-amber-100/80 line-clamp-2" title={preview(copy)}>
          Server version: {preview(copy)}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={onKeepMine}>
          Keep mine
        </Button>
        <Button size="sm" variant="primary" onClick={onUseServer}>
          Use server
        </Button>
      </div>
    </div>
  )
}
