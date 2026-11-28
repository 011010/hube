import { useEffect, useRef } from 'react'
import type { NoteTitleEntry } from '../../../utils/linkTitles'

export interface SuggestionDropdownProps {
  items: NoteTitleEntry[]
  selectedIndex: number
  /**
   * Viewport coordinates of the `[[` decoration from the suggestion utility.
   * `null` hides the panel instead of parking it in a corner.
   */
  rect: DOMRect | null
  /** Index picked with the mouse. Keyboard picks go through the extension. */
  onSelect: (index: number) => void
  /** Mouse hover moves the active row, matching the keyboard highlight. */
  onHover: (index: number) => void
}

/**
 * The `[[` autocomplete panel. Rendered through a portal into `document.body`
 * by the suggestion extension so it can use fixed positioning and is not
 * clipped by the editor's scroll container.
 *
 * Focus stays in the editor: rows react to `mousedown` with `preventDefault`
 * and the extension drives the active row from its keydown handler.
 */
export function SuggestionDropdown({
  items,
  selectedIndex,
  rect,
  onSelect,
  onHover,
}: SuggestionDropdownProps) {
  const activeRow = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // jsdom has no layout, so the method may be missing in tests.
    activeRow.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedIndex])

  const style = rect
    ? {
        top: rect.bottom + 4,
        left: Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 328)),
      }
    : { top: 0, left: 0, visibility: 'hidden' as const }

  return (
    <div
      role="listbox"
      aria-label="Note titles"
      className="fixed z-50 max-h-64 w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-surface-card py-1 shadow-lg"
      style={style}
    >
      {items.length === 0 ? (
        <p className="px-3 py-2 text-xs text-text-muted">No notes found</p>
      ) : (
        items.map((item, index) => {
          const active = index === selectedIndex
          return (
            <div
              key={item.id}
              ref={active ? activeRow : undefined}
              role="option"
              aria-selected={active}
              onMouseDown={(event) => {
                // Keep the editor selection (and focus) where the user typed.
                event.preventDefault()
                onSelect(index)
              }}
              onMouseEnter={() => onHover(index)}
              className={`cursor-pointer px-3 py-1.5 text-sm ${
                active
                  ? 'bg-accent/10 text-accent'
                  : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
              }`}
            >
              {item.title}
            </div>
          )
        })
      )}
    </div>
  )
}
