// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/react'
import { exitSuggestion } from '@tiptap/suggestion'
import type { NoteTitleEntry } from '../../utils/linkTitles'
import { BlockEditor } from './BlockEditor'
import { noteLinkSuggestKey } from './BlockEditor/extensions/noteLinkSuggest'
import { NOTE_LINK_LISTBOX_ID } from './BlockEditor/suggestionIds'

// Capture the instance the real hook creates without changing BlockEditor.
const captured = vi.hoisted(() => ({ editor: null as Editor | null }))

vi.mock('@tiptap/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tiptap/react')>()
  return {
    ...actual,
    useEditor: (...args: Parameters<typeof actual.useEditor>) => {
      const editor = actual.useEditor(...args)
      captured.editor = editor
      return editor
    },
  }
})

// React 19's `act` refuses to run without this flag in a test environment.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const EMPTY_DOC = JSON.stringify({ type: 'doc', content: [] })

describe('BlockEditor wikilink suggestions', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
    document.body.innerHTML = ''
    captured.editor = null
  })

  it('enables suggestions when titles arrive after the editor was created', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const onChange = vi.fn()

    const render = async (availableNotes?: NoteTitleEntry[]) => {
      await act(async () => {
        root!.render(
          <BlockEditor value={EMPTY_DOC} onChange={onChange} availableNotes={availableNotes} />,
        )
      })
    }

    await render()

    const editor = captured.editor
    expect(editor).not.toBeNull()
    expect(
      editor!.extensionManager.extensions.some((extension) => extension.name === 'noteLinkSuggest'),
    ).toBe(true)

    // The host has not opted in yet: the trigger must stay closed.
    await act(async () => {
      editor!.commands.setTextSelection(editor!.state.doc.content.size - 1)
      editor!.view.dispatch(editor!.state.tr.insertText('[['))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(editor!.view.dom.hasAttribute('aria-controls')).toBe(false)

    // Titles arrive later; the editor instance must survive the rerender.
    await render([{ id: 'a', title: 'Alpha' }])
    expect(captured.editor).toBe(editor)

    // The next transaction re-evaluates the now-enabled suggestion.
    await act(async () => {
      editor!.view.dispatch(editor!.state.tr.insertText('A'))
      // The suggestion resolves items in a microtask and paints the host.
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(document.querySelector('[role="listbox"]')).not.toBeNull()
    expect(document.body.textContent).toContain('Alpha')
    expect(editor!.view.dom.getAttribute('aria-controls')).toBe(NOTE_LINK_LISTBOX_ID)
    // A contenteditable textbox must not carry aria-expanded.
    expect(editor!.view.dom.hasAttribute('aria-expanded')).toBe(false)

    // Dismiss before the afterEach unmount: unmounting the dropdown root from
    // another root's unmount cleanup is outside act's synchronous scope and
    // React warns in tests. Editor-destroy cleanup itself is covered by the
    // extension's own DOM test.
    await act(async () => {
      exitSuggestion(editor!.view, noteLinkSuggestKey)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })

  it('re-decorates links when titles change, without recreating the editor', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const onChange = vi.fn()
    const value = JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Links to [[Target]].' }],
        },
      ],
    })

    const render = async (availableNotes?: NoteTitleEntry[]) => {
      await act(async () => {
        root!.render(
          <BlockEditor value={value} onChange={onChange} availableNotes={availableNotes} />,
        )
      })
    }

    // Enabled, but no titles yet: the link renders unresolved.
    await render([])
    const editor = captured.editor
    expect(editor).not.toBeNull()
    expect(container.querySelector('.note-link--unresolved')?.textContent).toBe('[[Target]]')
    expect(container.querySelector('[data-note-id]')).toBeNull()

    // Titles arrive: the SAME editor instance re-resolves the span. This is
    // the guard for BlockEditor's refresh dispatch, not for the plugin.
    await render([{ id: 'target', title: 'Target' }])
    expect(captured.editor).toBe(editor)
    const resolved = container.querySelector('.note-link')
    expect(resolved?.textContent).toBe('[[Target]]')
    expect(resolved?.classList.contains('note-link--unresolved')).toBe(false)
    expect(resolved?.getAttribute('data-note-id')).toBe('target')

    // Undefined titles disable decorations entirely (null semantics)...
    await render()
    expect(captured.editor).toBe(editor)
    expect(container.querySelector('.note-link')).toBeNull()

    // ...while an empty list re-enables them as unresolved.
    await render([])
    expect(captured.editor).toBe(editor)
    expect(container.querySelector('.note-link--unresolved')?.textContent).toBe('[[Target]]')
    expect(container.querySelector('[data-note-id]')).toBeNull()
  })
})
