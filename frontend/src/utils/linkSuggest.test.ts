import { describe, expect, it } from 'vitest'
import { filterNoteTitles, NOTE_TITLE_LIMIT } from './linkSuggest'
import type { NoteTitleEntry } from './linkTitles'

const note = (id: string, title: string): NoteTitleEntry => ({ id, title })

const titles = (notes: NoteTitleEntry[]) => notes.map((entry) => entry.title)

describe('filterNoteTitles', () => {
  it('lists the first titles alphabetically for an empty query', () => {
    const notes = [
      note('c', 'Charlie'),
      note('a', 'alpha'),
      note('b', 'Bravo'),
    ]

    expect(titles(filterNoteTitles(notes, ''))).toEqual(['alpha', 'Bravo', 'Charlie'])
  })

  it('treats a blank query as empty so a typed space does not hide every title', () => {
    const notes = [note('a', 'Alpha'), note('b', 'Beta')]

    expect(titles(filterNoteTitles(notes, '   '))).toEqual(['Alpha', 'Beta'])
    expect(titles(filterNoteTitles(notes, ' alpha '))).toEqual(['Alpha'])
  })

  it('matches case-insensitively, including non-ASCII letters', () => {
    const notes = [
      note('a', 'Café notes'),
      note('b', 'CAFÉ archive'),
      note('c', 'Tea'),
    ]

    expect(titles(filterNoteTitles(notes, 'café'))).toEqual(['CAFÉ archive', 'Café notes'])
  })

  it('puts prefix matches before substring matches, each alphabetically', () => {
    const notes = [
      note('1', 'My Alpha'),
      note('2', 'Alphabet'),
      note('3', 'Alpha'),
      note('4', 'Not a match whatever'),
    ]

    expect(titles(filterNoteTitles(notes, 'alp'))).toEqual(['Alpha', 'Alphabet', 'My Alpha'])
  })

  it('puts an exact-prefix match ahead of an alphabetically earlier substring', () => {
    // Alphabetically "Alpha zeta" comes first; the prefix match must win.
    const notes = [note('a', 'Alpha zeta'), note('b', 'zeta')]

    expect(titles(filterNoteTitles(notes, 'zeta'))).toEqual(['zeta', 'Alpha zeta'])
  })

  it('drops titles the wikilink syntax cannot represent', () => {
    const notes = [
      note('ok', 'Valid'),
      note('open', 'a[[b'),
      note('close', 'a]]b'),
      note('nl', 'a\nb'),
      note('cr', 'a\rb'),
      note('ls', 'a\u2028b'),
      note('ps', 'a\u2029b'),
    ]

    expect(titles(filterNoteTitles(notes, ''))).toEqual(['Valid'])
  })

  it('drops titles that are blank after trimming', () => {
    const notes = [
      note('ok', 'Valid'),
      note('empty', ''),
      note('spaces', '   '),
      note('tabs', '\t'),
    ]

    expect(titles(filterNoteTitles(notes, ''))).toEqual(['Valid'])
  })

  it('collapses duplicate titles to the last note, matching the title map', () => {
    const notes = [note('first', 'Duplicate'), note('second', 'Duplicate')]

    const result = filterNoteTitles(notes, 'dup')

    expect(result).toEqual([{ id: 'second', title: 'Duplicate' }])
  })

  it('caps the result, including the empty-query list', () => {
    const notes = Array.from({ length: NOTE_TITLE_LIMIT + 5 }, (_, index) =>
      note(`n${index}`, `Note ${String(index).padStart(2, '0')}`),
    )

    const capped = filterNoteTitles(notes, '')
    expect(capped).toHaveLength(NOTE_TITLE_LIMIT)
    expect(capped[0].title).toBe('Note 00')

    expect(filterNoteTitles(notes, 'note', 3)).toHaveLength(3)
    expect(filterNoteTitles(notes, 'note', 0)).toEqual([])
    expect(filterNoteTitles(notes, 'note', -1)).toEqual([])
  })

  it('returns no entries when nothing matches', () => {
    expect(filterNoteTitles([note('a', 'Alpha')], 'zzz')).toEqual([])
  })

  it('does not mutate the input list', () => {
    const notes = [note('b', 'Beta'), note('a', 'Alpha')]
    const before = [...notes]

    filterNoteTitles(notes, '')

    expect(notes).toEqual(before)
  })
})
