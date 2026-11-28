import { useEffect, useRef } from 'react'
import type { NoteTitleEntry } from '../../../utils/linkTitles'
import { NOTE_LINK_LISTBOX_ID, noteLinkOptionId } from './suggestionIds'

export interface SuggestionDropdownProps {
  items: NoteTitleEntry[]
  selectedIndex: number
  /** True while the async item request is in flight. */
  loading: boolean
  /** Index picked with the mouse. Keyboard picks go through the extension. */
  onSelect: (index: number) => void
  /** Mouse hover moves the active row, matching the keyboard highlight. */
  onHover: (index: number) => void
}

/**
 * The `[[` autocomplete panel. The suggestion utility mounts its host
 * (`props.mount`), which appends it to the document and keeps it anchored to
 * the caret; this component only renders the content inside that host.
 *
 * Focus stays in the editor: rows react to `mousedown` with `preventDefault`
 * and the extension drives the active row from its keydown handler.
 */
export function SuggestionDropdown({
  items,
  selectedIndex,
  loading,
  onSelect,
  onHover,
}: SuggestionDropdownProps) {
  const activeRow = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // jsdom has no layout, so the method may be missing in tests.
    activeRow.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedIndex])

  return (
    <div className="w-72 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-border bg-surface-card py-1 text-sm shadow-lg">
      {/* Outside the listbox: it is a status message, not an option. */}
      {items.length === 0 && (
        <p role="presentation" className="px-3 py-2 text-xs text-text-muted">
          {loading ? 'Searching…' : 'No notes found'}
        </p>
      )}
      <div
        id={NOTE_LINK_LISTBOX_ID}
        role="listbox"
        aria-label="Note titles"
        className="max-h-64 overflow-y-auto"
      >
        {items.map((item, index) => {
          const active = index === selectedIndex
          return (
            <div
              key={item.id}
              id={noteLinkOptionId(index)}
              ref={active ? activeRow : undefined}
              role="option"
              aria-selected={active}
              onMouseDown={(event) => {
                // Keep the editor selection (and focus) where the user typed.
                event.preventDefault()
                onSelect(index)
              }}
              onMouseEnter={() => onHover(index)}
              className={`cursor-pointer truncate px-3 py-1.5 ${
                active
                  ? 'bg-accent/10 text-accent'
                  : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
              }`}
            >
              {item.title}
            </div>
          )
        })}
      </div>
    </div>
  )
}
