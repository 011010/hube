import { describe, it, expect } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import type { Node as PMNode } from '@tiptap/pm/model'
import {
  buildDecorations,
  findNoteLinkDecorations,
  type NoteLinkDecoration,
} from './noteLinkDecorations'

// Minimal schema: enough blocks to place links at different depths without
// pulling in the editor or a DOM.
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
    hardBreak: { group: 'inline', inline: true, selectable: false },
    bulletList: { group: 'block', content: 'listItem+' },
    listItem: { content: 'paragraph+' },
    codeBlock: { group: 'block', content: 'text*', marks: '', code: true },
  },
})

const paragraph = (...content: PMNode[]) => schema.node('paragraph', null, content)
const document = (...content: PMNode[]) => schema.node('doc', null, content)
const link = (from: number, to: number, title: string, noteId?: string): NoteLinkDecoration => ({
  from,
  to,
  title,
  noteId,
})

describe('findNoteLinkDecorations', () => {
  it('decorates a link at text offset 0', () => {
    const doc = document(paragraph(schema.text('[[A]]')))
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([
      link(1, 6, 'A', 'note-a'),
    ])
  })

  it('decorates a link after leading text', () => {
    const doc = document(paragraph(schema.text('See [[A]]')))
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([
      link(5, 10, 'A', 'note-a'),
    ])
  })

  it('decorates a link inside a bullet list', () => {
    const doc = document(
      schema.node('bulletList', null, [
        schema.node('listItem', null, [paragraph(schema.text('[[A]]'))]),
      ]),
    )
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([
      link(3, 8, 'A', 'note-a'),
    ])
  })

  it('decorates a link that ends at the last text position', () => {
    const doc = document(paragraph(schema.text('ends [[A]]')))
    const links = findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))
    expect(links).toEqual([link(6, 11, 'A', 'note-a')])
    expect(links[0].to).toBeLessThan(doc.content.size)
  })

  it('trims the title before the lookup', () => {
    const doc = document(paragraph(schema.text('[[ A ]]')))
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([
      link(1, 8, ' A ', 'note-a'),
    ])
    // The raw, untrimmed title must not match.
    expect(findNoteLinkDecorations(doc, new Map([[' A ', 'note-a']]))).toEqual([
      link(1, 8, ' A '),
    ])
  })

  it('does not decorate a link split by a hard break', () => {
    const doc = document(
      paragraph(schema.text('[[A'), schema.node('hardBreak'), schema.text(']]')),
    )
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([])
  })

  it('reports unresolved links without a note id', () => {
    const doc = document(paragraph(schema.text('[[Missing]]')))
    expect(findNoteLinkDecorations(doc, new Map())).toEqual([link(1, 12, 'Missing')])
  })

  it('finds every link in a text node', () => {
    const doc = document(paragraph(schema.text('[[A]] and [[B]]')))
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([
      link(1, 6, 'A', 'note-a'),
      link(11, 16, 'B'),
    ])
  })

  it('does not decorate links inside a code block', () => {
    const doc = document(
      paragraph(schema.text('[[A]]')),
      schema.node('codeBlock', null, [schema.text('[[A]]')]),
    )
    // Only the paragraph's link decorates; code stays literal, matching the
    // autocomplete's codeBlock guard.
    expect(findNoteLinkDecorations(doc, new Map([['A', 'note-a']]))).toEqual([
      link(1, 6, 'A', 'note-a'),
    ])
  })
})

describe('buildDecorations', () => {
  const attrsOf = (decoration: unknown) =>
    (decoration as { type: { attrs: Record<string, string> } }).type.attrs

  it('adds the resolved class and data-note-id', () => {
    const doc = document(paragraph(schema.text('[[A]]')))
    const decorations = buildDecorations(doc, new Map([['A', 'note-a']])).find()
    expect(decorations).toHaveLength(1)
    expect(decorations[0].from).toBe(1)
    expect(decorations[0].to).toBe(6)
    expect(attrsOf(decorations[0])).toMatchObject({
      class: 'note-link',
      'data-note-id': 'note-a',
    })
  })

  it('adds only the unresolved class for missing notes', () => {
    const doc = document(paragraph(schema.text('[[Missing]]')))
    const decorations = buildDecorations(doc, new Map()).find()
    expect(decorations).toHaveLength(1)
    expect(attrsOf(decorations[0])).toEqual({ class: 'note-link note-link--unresolved' })
  })

  it('returns no decorations when the title map is null (disabled)', () => {
    const doc = document(paragraph(schema.text('[[A]] and [[Missing]]')))
    // An empty map would decorate both as unresolved; null must leave the
    // text alone. The app-level mapping from a missing `availableNotes` prop
    // to null is pinned in utils/linkTitles.test.ts.
    expect(buildDecorations(doc, null).find()).toEqual([])
    expect(buildDecorations(doc, new Map()).find()).toHaveLength(2)
  })
})
