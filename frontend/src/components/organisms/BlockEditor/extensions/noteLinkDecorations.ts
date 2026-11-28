import { Extension } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { findLinkRanges } from '../../../../utils/linkRanges'

export interface NoteLinkDecorationsOptions {
  /**
   * Title → note id map used when the plugin is created. Later title changes
   * arrive through the refresh meta, so rebuilds on document changes keep
   * using the latest map.
   */
  getNotes: () => Map<string, string>
  /** Called when a resolved link is clicked. */
  onOpenNote?: (id: string) => void
}

/** Lives in the extension storage so BlockEditor can update it on re-render. */
export interface NoteLinkDecorationsStorage {
  onOpenNote?: (id: string) => void
}

interface NoteLinkState {
  decorations: DecorationSet
  notes: Map<string, string>
}

interface RefreshMeta {
  notes: Map<string, string>
}

interface LinkSpec {
  noteId?: string
}

const RESOLVED_CLASS = 'note-link'
const UNRESOLVED_CLASS = 'note-link note-link--unresolved'

/**
 * BlockEditor dispatches `tr.setMeta(noteLinkDecorationsKey, { notes })` after
 * the title map changes; `apply` rebuilds the decorations on that meta.
 */
export const noteLinkDecorationsKey = new PluginKey<NoteLinkState>('noteLinkDecorations')

function buildDecorations(doc: PMNode, notes: Map<string, string>): DecorationSet {
  const decorations: Decoration[] = []

  doc.descendants((node, pos) => {
    const text = node.text
    if (!node.isText || !text) return

    for (const range of findLinkRanges(text)) {
      // extractLinks trims the captured title before resolving it.
      const noteId = notes.get(range.title.trim())
      const spec: LinkSpec | undefined = noteId ? { noteId } : undefined
      decorations.push(
        Decoration.inline(
          pos + range.from,
          pos + range.to,
          { class: noteId ? RESOLVED_CLASS : UNRESOLVED_CLASS },
          spec,
        ),
      )
    }
  })

  return DecorationSet.create(doc, decorations)
}

/**
 * Decorates `[[Title]]` spans without touching the document: decorations are
 * view-only, so `editor.getJSON()` is byte-identical with or without them.
 */
export const NoteLinkDecorations = Extension.create<
  NoteLinkDecorationsOptions,
  NoteLinkDecorationsStorage
>({
  name: 'noteLinkDecorations',

  addOptions() {
    return {
      getNotes: () => new Map<string, string>(),
      onOpenNote: undefined,
    }
  },

  addStorage() {
    return {
      onOpenNote: this.options.onOpenNote,
    }
  },

  addProseMirrorPlugins() {
    const { getNotes } = this.options
    const storage = this.storage

    return [
      new Plugin<NoteLinkState>({
        key: noteLinkDecorationsKey,

        state: {
          init: (_config, state: EditorState) => {
            const notes = getNotes()
            return { decorations: buildDecorations(state.doc, notes), notes }
          },
          apply: (tr, value, _oldState, newState) => {
            const meta = tr.getMeta(noteLinkDecorationsKey) as RefreshMeta | undefined
            if (meta?.notes) {
              return {
                decorations: buildDecorations(newState.doc, meta.notes),
                notes: meta.notes,
              }
            }
            if (!tr.docChanged) return value
            return {
              decorations: buildDecorations(newState.doc, value.notes),
              notes: value.notes,
            }
          },
        },

        props: {
          decorations: (state) => noteLinkDecorationsKey.getState(state)?.decorations,

          // ProseMirror has no `handleMouseDown` prop; `handleClick` provides
          // the same (view, pos, event) contract and only fires on a real click.
          handleClick: (view, pos, event) => {
            if (!storage.onOpenNote || event.button !== 0) return false

            const decorations = noteLinkDecorationsKey.getState(view.state)?.decorations
            const hit = decorations?.find(pos, pos).find((decoration) => {
              const spec = decoration.spec as LinkSpec | undefined
              return spec?.noteId && pos >= decoration.from && pos < decoration.to
            })

            const noteId = (hit?.spec as LinkSpec | undefined)?.noteId
            if (!noteId) return false

            event.preventDefault()
            storage.onOpenNote(noteId)
            return true
          },
        },
      }),
    ]
  },
})

/** Type-safe access to the extension storage kept on the editor instance. */
export function noteLinkStorage(editor: Editor): NoteLinkDecorationsStorage | undefined {
  return (editor.storage as unknown as Record<string, NoteLinkDecorationsStorage | undefined>)
    .noteLinkDecorations
}
