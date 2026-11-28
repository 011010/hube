import { describe, it, expect } from 'vitest'
import { buildTitleMap, sameTitleMap } from './linkTitles'

describe('buildTitleMap', () => {
  it('returns null when the host supplies no notes', () => {
    // `availableNotes` is undefined until the editor opts in. Returning null
    // disables decorations; an empty map would render every link unresolved.
    expect(buildTitleMap(undefined)).toBeNull()
  })

  it('returns an enabled, empty map for an empty note list', () => {
    const map = buildTitleMap([])
    expect(map).toBeInstanceOf(Map)
    expect(map?.size).toBe(0)
  })

  it('maps titles to note ids', () => {
    expect(
      buildTitleMap([
        { id: 'note-a', title: 'A' },
        { id: 'note-b', title: 'Other Note' },
      ]),
    ).toEqual(
      new Map([
        ['A', 'note-a'],
        ['Other Note', 'note-b'],
      ]),
    )
  })

  it('keeps the last note when two share a title', () => {
    // Titles are not unique in the backend. Last wins, matching the order the
    // list endpoint returns.
    const map = buildTitleMap([
      { id: 'first', title: 'Duplicate' },
      { id: 'second', title: 'Duplicate' },
    ])
    expect(map?.get('Duplicate')).toBe('second')
    expect(map?.size).toBe(1)
  })
})

describe('sameTitleMap', () => {
  it('treats two disabled maps as equal', () => {
    expect(sameTitleMap(null, null)).toBe(true)
  })

  it('treats disabled and enabled maps as different, even when enabled is empty', () => {
    expect(sameTitleMap(null, new Map())).toBe(false)
    expect(sameTitleMap(new Map(), null)).toBe(false)
  })

  it('compares enabled maps by value, ignoring key order', () => {
    const a = new Map([
      ['A', 'note-a'],
      ['B', 'note-b'],
    ])
    const b = new Map([
      ['B', 'note-b'],
      ['A', 'note-a'],
    ])
    expect(sameTitleMap(a, b)).toBe(true)
    expect(sameTitleMap(new Map(), new Map())).toBe(true)
  })

  it('detects different sizes, titles and ids', () => {
    const a = new Map([['A', 'note-a']])
    expect(sameTitleMap(a, new Map())).toBe(false)
    expect(sameTitleMap(a, new Map([['B', 'note-a']]))).toBe(false)
    expect(sameTitleMap(a, new Map([['A', 'note-other']]))).toBe(false)
  })
})
