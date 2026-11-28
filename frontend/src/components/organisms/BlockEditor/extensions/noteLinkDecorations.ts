import { Extension } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { skipTrailingNodeMeta } from '@tiptap/extensions'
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

export interface NoteLinkDecoration {
  /** Document position of the opening `[[`. */
  from: number
  /** Document position just past the closing `]]`. */
  to: number
  title: string
  /** Set when the trimmed title resolves to a note. */
  noteId?: string
}

const RESOLVED_CLASS = 'note-link'
const UNRESOLVED_CLASS = 'note-link note-link--unresolved'

/**
 * BlockEditor dispatches `tr.setMeta(noteLinkDecorationsKey, { notes })` after
 * the title map changes; `apply` rebuilds the decorations on that meta.
 */
export const noteLinkDecorationsKey = new PluginKey<NoteLinkState>('noteLinkDecorations')

/**
 * Pure range finder over a ProseMirror document. Offsets are document
 * positions. Titles are trimmed before the case-sensitive lookup, matching
 * the backend's `extractLinks`.
 */
export function findNoteLinkDecorations(
  doc: PMNode,
  notes: Map<string, string>,
): NoteLinkDecoration[] {
  const links: NoteLinkDecoration[] = []

  doc.descendants((node, pos) => {
    const text = node.text
    if (!node.isText || !text) return

    for (const range of findLinkRanges(text)) {
      links.push({
        from: pos + range.from,
        to: pos + range.to,
        title: range.title,
        noteId: notes.get(range.title.trim()),
      })
    }
  })

  return links
}

/** Decorates `[[Title]]` spans without touching the document. */
export function buildDecorations(doc: PMNode, notes: Map<string, string>): DecorationSet {
  const decorations = findNoteLinkDecorations(doc, notes).map((link) =>
    Decoration.inline(
      link.from,
      link.to,
      {
        class: link.noteId ? RESOLVED_CLASS : UNRESOLVED_CLASS,
        ...(link.noteId ? { 'data-note-id': link.noteId } : {}),
      },
      link.noteId ? { noteId: link.noteId } : undefined,
    ),
  )

  return DecorationSet.create(doc, decorations)
}

/**
 * Rebuilds the decorations with a new title map. The transaction has no doc
 * steps; `skipTrailingNodeMeta` stops StarterKit's TrailingNode from appending
 * a paragraph to a document that ends in a non-paragraph node, which would
 * otherwise turn a view-only refresh into a stored-block change.
 */
export function refreshNoteLinkDecorations(editor: Editor, notes: Map<string, string>): void {
  if (editor.isDestroyed) return

  editor.view.dispatch(
    editor.state.tr
      .setMeta(noteLinkDecorationsKey, { notes })
      .setMeta(skipTrailingNodeMeta, true),
  )
}

/**
 * Decorates `[[Title]]` spans without touching the document: decorations are
 * view-only, so `editor.getJSON()` is byte-identical with or without them.
 */
export const NoteLinkDecorations = Extension.create<NoteLinkDecorationsOptions>({
  name: 'noteLinkDecorations',

  addOptions() {
    return {
      getNotes: () => new Map<string, string>(),
      onOpenNote: undefined,
    }
  },

  addProseMirrorPlugins() {
    const { getNotes, onOpenNote } = this.options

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
          // the same (view, pos, event) contract. Returning true makes
          // ProseMirror call event.preventDefault() itself.
          handleClick: (view, pos, event) => {
            if (!onOpenNote || event.button !== 0) return false

            // The right half of the final glyph resolves to the position just
            // past the decoration, so trust the DOM span first.
            const target = event.target instanceof Element ? event.target : null
            const linkElement = target?.closest<HTMLElement>('.note-link[data-note-id]')
            const domNoteId = linkElement?.dataset.noteId
            if (domNoteId) {
              onOpenNote(domNoteId)
              return true
            }

            const decorations = noteLinkDecorationsKey.getState(view.state)?.decorations
            const hit = decorations?.find(pos, pos).find((decoration) => {
              const spec = decoration.spec as LinkSpec | undefined
              return spec?.noteId && pos >= decoration.from && pos < decoration.to
            })

            const noteId = (hit?.spec as LinkSpec | undefined)?.noteId
            if (!noteId) return false

            onOpenNote(noteId)
            return true
          },
        },
      }),
    ]
  },
})
