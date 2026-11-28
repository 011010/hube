// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/react'
import type { EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import {
  NoteLinkDecorations,
  noteLinkDecorationsKey,
  refreshNoteLinkDecorations,
} from './noteLinkDecorations'

// Ending in a task list is the TrailingNode trap: it appends a paragraph on
// any transaction when the last node is not a paragraph.
const content = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text: '[[A]] and [[Missing]]' }],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '[[B]]' }],
            },
          ],
        },
      ],
    },
  ],
}

function createEditor(notes: Map<string, string>, onOpenNote?: (id: string) => void) {
  const element = document.createElement('div')
  document.body.appendChild(element)

  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: false }),
      NoteLinkDecorations.configure({
        getNotes: () => notes,
        onOpenNote,
      }),
    ],
    content,
  })

  return { editor, element }
}

describe('refreshNoteLinkDecorations', () => {
  let editor: Editor | null = null

  afterEach(() => {
    editor?.destroy()
    editor = null
    document.body.innerHTML = ''
  })

  it('rebuilds decorations without mutating a document that ends in a task list', () => {
    const created = createEditor(new Map([['A', 'note-a']]))
    editor = created.editor

    const before = editor.state.doc
    expect(before.lastChild?.type.name).toBe('taskList')
    expect(noteLinkDecorationsKey.getState(editor.state)?.notes.has('B')).toBe(false)

    refreshNoteLinkDecorations(
      editor,
      new Map([
        ['A', 'note-a'],
        ['B', 'note-b'],
      ]),
    )

    expect(editor.state.doc.eq(before)).toBe(true)
    expect(editor.state.doc.lastChild?.type.name).toBe('taskList')
    expect(noteLinkDecorationsKey.getState(editor.state)?.notes.get('B')).toBe('note-b')
    expect(created.element.querySelector('[data-note-id="note-b"]')).not.toBeNull()
  })

  it('opens resolved links from the DOM and from the position fallback only', () => {
    const onOpenNote = vi.fn()
    const created = createEditor(new Map([['A', 'note-a']]), onOpenNote)
    editor = created.editor

    const noteLinkPlugin = editor.state.plugins.find(
      (plugin) => plugin.spec.key === noteLinkDecorationsKey,
    )
    const handleClick = noteLinkPlugin?.props.handleClick as
      | ((view: EditorView, pos: number, event: MouseEvent) => boolean)
      | undefined
    expect(handleClick).toBeTypeOf('function')
    const click = handleClick as NonNullable<typeof handleClick>

    const linkElement = created.element.querySelector<HTMLElement>('[data-note-id="note-a"]')
    expect(linkElement).not.toBeNull()

    // DOM-first path: the right half of the final glyph maps past `to`.
    const fromDom = { button: 0, target: linkElement } as unknown as MouseEvent
    expect(click(editor.view, 0, fromDom)).toBe(true)
    expect(onOpenNote).toHaveBeenCalledWith('note-a')

    // Position fallback when the event target is not a resolved link span.
    const decorations = noteLinkDecorationsKey.getState(editor.state)?.decorations.find() ?? []
    const resolved = decorations.find((decoration) => decoration.spec?.noteId === 'note-a')
    const unresolved = decorations.find((decoration) => !decoration.spec?.noteId)
    expect(resolved).toBeDefined()
    expect(unresolved).toBeDefined()

    const plainTarget = document.createElement('span')
    const fromPosition = { button: 0, target: plainTarget } as unknown as MouseEvent
    expect(click(editor.view, resolved!.from, fromPosition)).toBe(true)
    expect(onOpenNote).toHaveBeenCalledTimes(2)

    // Unresolved decorations never open, whether hit by DOM or position.
    const unresolvedElement = created.element.querySelector<HTMLElement>(
      '.note-link--unresolved',
    )
    expect(unresolvedElement).not.toBeNull()
    expect(
      click(editor.view, 0, { button: 0, target: unresolvedElement } as unknown as MouseEvent),
    ).toBe(false)
    expect(
      click(editor.view, unresolved!.from, {
        button: 0,
        target: plainTarget,
      } as unknown as MouseEvent),
    ).toBe(false)
    expect(onOpenNote).toHaveBeenCalledTimes(2)
  })
})
