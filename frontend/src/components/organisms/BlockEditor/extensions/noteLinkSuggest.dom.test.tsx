// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { Editor } from '@tiptap/react'
import type { EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import type { SuggestionProps } from '@tiptap/suggestion'
import type { NoteTitleEntry } from '../../../../utils/linkTitles'
import { NOTE_LINK_LISTBOX_ID, noteLinkOptionId } from '../suggestionIds'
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
  editorDOM: HTMLElement = document.createElement('div'),
): SuggestionProps<NoteTitleEntry, NoteTitleEntry> {
  return {
    editor: { view: { dom: editorDOM } } as unknown as Editor,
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
    // Emulates the utility's createMount: append the host, return cleanup.
    mount: (element: HTMLElement) => {
      document.body.appendChild(element)
      return () => element.remove()
    },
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

  it('mounts the host through the utility and detaches it on exit', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const hosts: HTMLElement[] = []
    const detach = vi.fn()
    const props = suggestionProps(command, [note('a', 'Alpha')], {
      mount: (element) => {
        hosts.push(element)
        document.body.appendChild(element)
        return () => {
          detach()
          element.remove()
        }
      },
    })

    act(() => renderer.onStart(props))

    expect(hosts).toHaveLength(1)
    expect(hosts[0].isConnected).toBe(true)
    expect(hosts[0].querySelector('[role="listbox"]')).not.toBeNull()

    act(() => renderer.onExit(props))

    expect(detach).toHaveBeenCalledTimes(1)
    expect(hosts[0].isConnected).toBe(false)
  })

  it('wires the contenteditable ARIA state and moves the active descendant', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const items = [note('a', 'Alpha'), note('b', 'Beta')]
    const editorDOM = document.createElement('div')
    const props = suggestionProps(command, items, {}, editorDOM)

    act(() => renderer.onStart(props))

    // The editor is a textbox: aria-expanded is invalid and never set.
    expect(editorDOM.hasAttribute('aria-expanded')).toBe(false)
    expect(editorDOM.getAttribute('aria-controls')).toBe(NOTE_LINK_LISTBOX_ID)
    expect(editorDOM.getAttribute('aria-activedescendant')).toBe(noteLinkOptionId(0))
    expect(document.getElementById(NOTE_LINK_LISTBOX_ID)).not.toBeNull()

    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    act(() => {
      renderer.onKeyDown({ view: {} as EditorView, event, range: props.range })
    })
    expect(editorDOM.getAttribute('aria-activedescendant')).toBe(noteLinkOptionId(1))

    act(() => renderer.onExit(props))

    expect(editorDOM.hasAttribute('aria-controls')).toBe(false)
    expect(editorDOM.hasAttribute('aria-activedescendant')).toBe(false)
  })

  it('clears the active descendant when results drop to zero while open', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const editorDOM = document.createElement('div')
    const withItems = suggestionProps(command, [note('a', 'Alpha')], {}, editorDOM)
    const empty = suggestionProps(command, [], {}, editorDOM)

    act(() => renderer.onStart(withItems))
    expect(editorDOM.getAttribute('aria-activedescendant')).toBe(noteLinkOptionId(0))

    act(() => renderer.onUpdate(empty))

    // The listbox is still open, but there is no row to point at.
    expect(editorDOM.hasAttribute('aria-activedescendant')).toBe(false)
    expect(editorDOM.getAttribute('aria-controls')).toBe(NOTE_LINK_LISTBOX_ID)
    expect(document.body.textContent).toContain('No notes found')
  })

  it('shows a search status instead of the empty state while loading', () => {
    const renderer = makeRenderer()
    const command = vi.fn()
    const loading = suggestionProps(command, [], { loading: true })
    const loaded = suggestionProps(command, [note('a', 'Alpha')])

    act(() => renderer.onStart(loading))
    expect(document.body.textContent).toContain('Searching…')
    // Announced as a status message, outside the listbox.
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Searching…')
    expect(document.querySelector('[role="option"]')).toBeNull()

    act(() => renderer.onUpdate(loaded))
    expect(document.body.textContent).not.toContain('Searching…')
    expect(optionTitles()).toEqual(['Alpha'])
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

  it('takes the last trigger when a closed link precedes a new one', () => {
    const created = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'x [[A]] y [[B' }] },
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
    ).toEqual({ range: { from: 11, to: end }, query: 'B', text: '[[B' })
  })

  it('stops at a hard break', () => {
    const created = createEditor({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '[[First' },
            { type: 'hardBreak' },
            { type: 'text', text: 'Second' },
          ],
        },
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

  it('mounts outside a code block and cleans up on editor destroy', async () => {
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

  it('dismisses when the pointer goes down outside the popup and editor', async () => {
    const created = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '[[Al' }] }],
    })

    await act(async () => {
      created.commands.setTextSelection(created.state.doc.content.size - 1)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(document.querySelector('[role="listbox"]')).not.toBeNull()
    expect(created.view.dom.getAttribute('aria-controls')).toBe(NOTE_LINK_LISTBOX_ID)

    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, cancelable: true }),
      )
      await Promise.resolve()
    })

    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(created.view.dom.hasAttribute('aria-controls')).toBe(false)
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
