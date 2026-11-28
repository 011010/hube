import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Badge } from '../atoms/Badge'
import { LABEL_CLASS } from './fieldStyles'
import { useBacklinks } from '../../hooks/useNotes'

interface BacklinksPanelProps {
  noteId: string
  onOpenNote: (id: string) => void
}

/**
 * Incoming references for the open note: resolved `[[links]]` plus plain-text
 * mentions whose target did not exist when the source was saved. Renders
 * nothing while there is nothing to show, so notes nobody links to yet do not
 * grow an empty box.
 */
export function BacklinksPanel({ noteId, onOpenNote }: BacklinksPanelProps) {
  const { data } = useBacklinks(noteId)
  const [expanded, setExpanded] = useState(true)
  const listId = useId()

  // Background refetches keep the previous list, so this only hides the panel
  // on a first load or a genuinely empty result.
  if (!data || data.length === 0) return null

  return (
    <section className="shrink-0 border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full items-center gap-1.5 text-left"
      >
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={`shrink-0 text-text-muted transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
        <span className={LABEL_CLASS}>Backlinks ({data.length})</span>
      </button>

      <ul
        id={listId}
        hidden={!expanded}
        className="mt-2 flex max-h-40 flex-col gap-0.5 overflow-y-auto"
      >
        {data.map((backlink) => {
          const snippetId = `${listId}-snippet-${backlink.note_id}`
          return (
            <li key={backlink.note_id}>
              <button
                type="button"
                onClick={() => onOpenNote(backlink.note_id)}
                aria-describedby={backlink.snippet ? snippetId : undefined}
                className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
              >
                <span className="flex w-full items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">
                    {backlink.title}
                  </span>
                  <Badge
                    label={backlink.resolved ? 'link' : 'mention'}
                    variant={backlink.resolved ? 'accent' : 'default'}
                  />
                </span>
                {backlink.snippet && (
                  <span id={snippetId} className="w-full truncate text-xs text-text-muted">
                    {backlink.snippet}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
