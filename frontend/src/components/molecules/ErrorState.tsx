import { Button } from '../atoms/Button'

interface ErrorStateProps {
  title: string
  error?: unknown
  onRetry?: () => void
}

// One honest failure state: what failed, the cause when the server gave one,
// and the way out. A page must never render its empty state here instead.
export function ErrorState({ title, error, onRetry }: ErrorStateProps) {
  const detail = error instanceof Error ? error.message : null
  return (
    <div role="alert" className="rounded-xl border border-border bg-surface-elevated p-4">
      <p className="text-sm text-text-secondary">
        {title}
        {detail ? ` ${detail}` : ''}
      </p>
      {onRetry && (
        <Button size="sm" variant="ghost" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}
