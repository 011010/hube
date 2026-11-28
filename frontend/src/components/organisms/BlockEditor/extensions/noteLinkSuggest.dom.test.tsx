// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { Editor } from '@tiptap/react'
import type { EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import type { SuggestionProps } from '@tiptap/suggestion'
import type { NoteTitleEntry } from '../../../../utils/linkTitles'
import { NoteLinkDecorations } from './noteLinkDecorations'
import {
  createSuggestionRenderer,
  findWikiLinkMatch,
  noteLinkSuggestKey,
  NoteLinkSuggest,
} from './noteLinkSuggest'

// React 19's `act` refuses to run without this flag in a test environment.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const note = (id: string, title: string): NoteTitleEntry => ({ id, title })

function suggestionProps(
  command: (item: NoteTitleEntry) => void,
  items: NoteTitleEntry[],
  overrides: Partial<SuggestionProps<NoteTitleEntry, NoteTitleEntry>> = {},
): SuggestionProps<NoteTitleEntry, NoteTitleEntry> {
  return {
    editor: {} as Editor,
    range: { from: 1, to: 3 },
    query: '',
    text: '[[',
    items,
    command,
    decorationNode: null,
    clientRect: () => new DOMRect(10, 20, 0, 16),
    placement: 'bottom-start',
    offset: { mainAxis: 4, crossAxis: 0 },
    flip: true,
    floatingUi: { placement: 'bottom-start', strategy: 'absolute', middleware: [] },
    mount: () => () => {},
    loading: false,
    ...overrides,
  }
}

function optionTitles(): (string | null)[] {
  return Array.from(document.querySelectorAll('[role="option"]')).map(
    (option) => option.textContent,
  )
}

function activeTitle(): string | null {
  const active = document.querySelector('[role="option"][aria-selected="true"]')
  return active?.textContent ?? null
}

describe('createSuggestionRenderer', () => {
  const renderers: ReturnType<typeof createSuggestionRenderer>[] = []

  function makeRenderer() {
    const renderer = createSuggestionRenderer()
    renderers.push(renderer)
    return renderer
  }

  afterEach(() => {
    act(() => {
      for (const renderer of renderers) renderer.destroy()
    })
    renderers.length = 0
    document.body.innerHTML = ''
  })

  it('mounts a listbox and moves the selection with the arrow keys', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const items = [note('a', 'Alpha'), note('b', 'Beta'), note('c', 'Charlie')]
    const props = suggestionProps(command, items)

    act(() => renderer.onStart(props))

    expect(document.querySelector('[role="listbox"]')).not.toBeNull()
    expect(optionTitles()).toEqual(['Alpha', 'Beta', 'Charlie'])
    expect(activeTitle()).toBe('Alpha')

    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true })
      const handled = renderer.onKeyDown({ view: {} as EditorView, event, range: props.range })
      return { handled, event }
    }

    act(() => {
      expect(press('ArrowDown').handled).toBe(true)
    })
    expect(activeTitle()).toBe('Beta')

    act(() => {
      expect(press('ArrowDown').handled).toBe(true)
    })
    expect(activeTitle()).toBe('Charlie')

    // Wraps forward to the first row.
    act(() => {
      expect(press('ArrowDown').handled).toBe(true)
    })
    expect(activeTitle()).toBe('Alpha')

    // Wraps backward to the last row.
    act(() => {
      expect(press('ArrowUp').handled).toBe(true)
    })
    expect(activeTitle()).toBe('Charlie')

    act(() => {
      expect(press('ArrowUp').handled).toBe(true)
    })
    expect(activeTitle()).toBe('Beta')
  })

  it('calls command with the active item on Enter and prevents the newline', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const items = [note('a', 'Alpha'), note('b', 'Beta')]
    const props = suggestionProps(command, items)

    act(() => renderer.onStart(props))

    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    let handled = false
    act(() => {
      handled = renderer.onKeyDown({ view: {} as EditorView, event, range: props.range })
    })

    expect(handled).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(command).toHaveBeenCalledWith(items[0])
  })

  it('selects with the mouse without stealing focus', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const items = [note('a', 'Alpha'), note('b', 'Beta')]
    const props = suggestionProps(command, items)

    act(() => renderer.onStart(props))

    const beta = document.querySelectorAll<HTMLElement>('[role="option"]')[1]
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => {
      beta.dispatchEvent(mouseDown)
    })

    expect(mouseDown.defaultPrevented).toBe(true)
    expect(command).toHaveBeenCalledWith(items[1])
  })

  it('does not consume Enter while there are no items', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const props = suggestionProps(command, [])

    act(() => renderer.onStart(props))
    expect(document.body.textContent).toContain('No notes found')

    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    let handled = true
    act(() => {
      handled = renderer.onKeyDown({ view: {} as EditorView, event, range: props.range })
    })

    expect(handled).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(command).not.toHaveBeenCalled()
  })

  it('re-renders with fresh items and survives updates after exit', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const initial = suggestionProps(command, [])
    const loaded = suggestionProps(command, [note('a', 'Alpha')])

    act(() => renderer.onStart(initial))
    act(() => renderer.onUpdate(loaded))
    expect(optionTitles()).toEqual(['Alpha'])

    act(() => renderer.onExit(loaded))
    expect(document.querySelector('[role="listbox"]')).toBeNull()

    // The plugin aborts pending item requests on exit, but a late update must
    // still be a no-op rather than painting into an unmounted root.
    expect(() => renderer.onUpdate(loaded)).not.toThrow()
    expect(document.querySelector('[role="listbox"]')).toBeNull()

    // Double exit is safe.
    expect(() => renderer.onExit(loaded)).not.toThrow()
  })
})

describe('NoteLinkSuggest', () => {
  let editor: Editor | null = null

  afterEach(() => {
    // Destroying the editor must unmount the dropdown (plugin view destroy).
    act(() => {
      editor?.destroy()
    })
    editor = null
    document.body.innerHTML = ''
  })

  function createEditor(content: object) {
    const element = document.createElement('div')
    document.body.appendChild(element)

    editor = new Editor({
      element,
      extensions: [
        StarterKit,
        NoteLinkDecorations.configure({
          getNotes: () => new Map([['Alpha', 'a'], ['R&D <draft>', 'b']]),
        }),
        NoteLinkSuggest.configure({
          getNotes: () => [note('a', 'Alpha'), note('b', 'R&D <draft>')],
        }),
      ],
      content,
    })
    return editor
  }

  it('matches a multi-character trigger with spaces anywhere in the line', () => {
    const created = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'see [[My Project' }] }],
    })
    const end = created.state.doc.content.size - 1

    expect(
      findWikiLinkMatch({
        char: '[[',
        allowSpaces: false,
        allowToIncludeChar: false,
        allowedPrefixes: null,
        startOfLine: false,
        $position: created.state.doc.resolve(end),
      }),
    ).toEqual({ range: { from: 5, to: end }, query: 'My Project', text: '[[My Project' })
  })

  it('ignores a closed link on the same line', () => {
    const created = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '[[Alpha]] and more typing' }] },
      ],
    })
    const end = created.state.doc.content.size - 1

    expect(
      findWikiLinkMatch({
        char: '[[',
        allowSpaces: false,
        allowToIncludeChar: false,
        allowedPrefixes: null,
        startOfLine: false,
        $position: created.state.doc.resolve(end),
      }),
    ).toBeNull()
  })

  it('does not activate inside a code block', async () => {
    const created = createEditor({
      type: 'doc',
      content: [{ type: 'codeBlock', content: [{ type: 'text', text: '[[Al' }] }],
    })
    expect(created.state.doc.lastChild?.type.name).toBe('codeBlock')

    const end = created.state.doc.content.size - 1

    // The matcher itself would match; `allow` is what keeps the plugin off.
    expect(
      findWikiLinkMatch({
        char: '[[',
        allowSpaces: false,
        allowToIncludeChar: false,
        allowedPrefixes: null,
        startOfLine: false,
        $position: created.state.doc.resolve(end),
      }),
    ).toEqual({ range: { from: 1, to: end }, query: 'Al', text: '[[Al' })

    await act(async () => {
      created.commands.setTextSelection(end)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(noteLinkSuggestKey.getState(created.state)?.active).toBe(false)
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })

  it('opens a portal outside a code block and cleans it up on editor destroy', async () => {
    const created = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '[[Al' }] }],
    })

    await act(async () => {
      created.commands.setTextSelection(created.state.doc.content.size - 1)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(noteLinkSuggestKey.getState(created.state)?.active).toBe(true)
    const listbox = document.querySelector('[role="listbox"]')
    expect(listbox).not.toBeNull()
    expect(listbox?.textContent).toContain('Alpha')

    act(() => created.destroy())
    editor = null
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })

  it('replaces the trigger range with plain text the decoration can resolve', async () => {
    const created = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '[[R&' }] }],
    })

    await act(async () => {
      created.commands.setTextSelection(created.state.doc.content.size - 1)
      await Promise.resolve()
      await Promise.resolve()
    })

    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (row) => row.textContent === 'R&D <draft>',
    )
    expect(option).toBeDefined()

    await act(async () => {
      option!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    // Plain text, not HTML: `<` and `&` survive verbatim, and the whole
    // `[[R&` trigger is replaced (no leftover prefix).
    expect(created.state.doc.textContent).toBe('[[R&D <draft>]]')
    expect(created.view.dom.querySelector('.note-link[data-note-id="b"]')).not.toBeNull()
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })
})
