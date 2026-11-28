import { Extension } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'
import Suggestion from '@tiptap/suggestion'
import type {
  SuggestionKeyDownProps,
  SuggestionMatch,
  SuggestionProps,
  Trigger,
} from '@tiptap/suggestion'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { filterNoteTitles } from '../../../../utils/linkSuggest'
import type { NoteTitleEntry } from '../../../../utils/linkTitles'
import { SuggestionDropdown } from '../SuggestionDropdown'

/** The wikilink opener, and the only trigger this suggestion reacts to. */
export const WIKILINK_TRIGGER = '[['

export const noteLinkSuggestKey = new PluginKey('noteLinkSuggest')

export interface NoteLinkSuggestOptions {
  /**
   * A getter so an editor created once still observes the title list after
   * the initial render (the notes query resolves asynchronously).
   */
  getNotes: () => NoteTitleEntry[]
}

/**
 * Matches `[[query` immediately before the caret.
 *
 * The built-in matcher also accepts a multi-character `char`, but it reads a
 * single text node and its options cannot express both "titles contain
 * spaces" and "a closed `[[Title]]` is not a trigger": `allowSpaces` extends
 * the match to the end of the line, so text typed after a finished link
 * reopens the dropdown with `Title]] ...` as the query. This matcher reads
 * the whole textblock (marks can split the node) and stops at `]]` or a hard
 * break.
 */
export function findWikiLinkMatch({ $position }: Trigger): SuggestionMatch {
  // The leaf text keeps offsets aligned when the block contains an inline
  // atom (for example an image) before the trigger.
  const textBefore = $position.parent.textBetween(0, $position.parentOffset, '\n', '\n')
  const start = textBefore.lastIndexOf(WIKILINK_TRIGGER)

  if (start === -1) return null

  const query = textBefore.slice(start + WIKILINK_TRIGGER.length)

  // A completed link is done being edited; a hard break starts a new line.
  if (query.includes(']]') || query.includes('\n')) return null

  const from = $position.start() + start
  if (from >= $position.pos) return null

  return {
    range: { from, to: $position.pos },
    query,
    text: WIKILINK_TRIGGER + query,
  }
}

function isInCodeBlock(editor: Editor): boolean {
  return editor.state.selection.$from.parent.type.name === 'codeBlock'
}

export interface NoteLinkSuggestionRenderer {
  onStart: (props: SuggestionProps<NoteTitleEntry, NoteTitleEntry>) => void
  onUpdate: (props: SuggestionProps<NoteTitleEntry, NoteTitleEntry>) => void
  onExit: (props: SuggestionProps<NoteTitleEntry, NoteTitleEntry>) => void
  onKeyDown: (props: SuggestionKeyDownProps) => boolean
  destroy: () => void
}

/**
 * Creates the render object for the suggestion utility. The utility calls
 * `render()` once per editor, then drives this object for every open/close
 * cycle. The dropdown is rendered through a portal into `document.body` and
 * positioned with fixed coordinates from `clientRect()`.
 */
export function createSuggestionRenderer(): NoteLinkSuggestionRenderer {
  let current: SuggestionProps<NoteTitleEntry, NoteTitleEntry> | null = null
  let selected = 0
  let host: HTMLDivElement | null = null
  let root: Root | null = null

  const choose = (index: number) => {
    const item = current?.items[index]
    if (!item) return
    current?.command(item)
  }

  const paint = () => {
    if (!root || !current) return
    const props = current

    root.render(
      createPortal(
        <SuggestionDropdown
          items={props.items}
          selectedIndex={selected}
          rect={props.clientRect?.() ?? null}
          onSelect={choose}
          onHover={(index) => {
            if (index === selected) return
            selected = index
            paint()
          }}
        />,
        document.body,
      ),
    )
  }

  const destroy = () => {
    const mounted = root
    root = null
    current = null
    selected = 0
    if (mounted) mounted.unmount()
    host?.remove()
    host = null
  }

  return {
    onStart(props) {
      // Defensive: a second start without an exit must not leak a root.
      destroy()
      current = props
      selected = 0
      host = document.createElement('div')
      root = createRoot(host)
      paint()
    },

    onUpdate(props) {
      // A late async items update after onExit has nothing to paint.
      if (!root) return
      current = props
      selected = 0
      paint()
    },

    onExit: destroy,

    onKeyDown({ event }) {
      if (!current) return false
      const count = current.items.length
      if (count === 0) return false

      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault()
          selected = (selected + 1) % count
          paint()
          return true
        case 'ArrowUp':
          event.preventDefault()
          selected = (selected - 1 + count) % count
          paint()
          return true
        case 'Enter':
          event.preventDefault()
          choose(selected)
          return true
        default:
          // Escape exits the suggestion before this handler in @tiptap/suggestion.
          return false
      }
    },

    destroy,
  }
}

export const NoteLinkSuggest = Extension.create<NoteLinkSuggestOptions>({
  name: 'noteLinkSuggest',

  addOptions() {
    return {
      getNotes: () => [],
    }
  },

  addProseMirrorPlugins() {
    const { getNotes } = this.options

    return [
      Suggestion<NoteTitleEntry, NoteTitleEntry>({
        editor: this.editor,
        pluginKey: noteLinkSuggestKey,
        char: WIKILINK_TRIGGER,
        // `[[` is meaningful anywhere, not only after a space.
        allowedPrefixes: null,
        findSuggestionMatch: findWikiLinkMatch,
        items: ({ editor, query }) =>
          isInCodeBlock(editor) ? [] : filterNoteTitles(getNotes(), query),
        // `items` alone would still open an empty dropdown; refusing the match
        // keeps the plugin inactive inside code blocks.
        allow: ({ state }) => state.selection.$from.parent.type.name !== 'codeBlock',
        command: ({ editor, range, props }) => {
          // Plain text: insertText never parses the title as HTML, and the
          // decoration plugin picks the new span up on the next doc change.
          editor.view.dispatch(
            editor.state.tr.insertText(`[[${props.title}]]`, range.from, range.to),
          )
        },
        render: () => createSuggestionRenderer(),
      }),
    ]
  },
})
