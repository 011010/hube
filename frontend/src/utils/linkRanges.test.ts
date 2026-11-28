import { describe, it, expect } from 'vitest'
import { findLinkRanges } from './linkRanges'
import type { LinkRange } from './linkRanges'

interface LinkRangeCase {
  name: string
  text: string
  want: LinkRange[]
}

// The Go backend resolves note links with regexp.MustCompile(`\[\[(.+?)\]\]`).
// Every case below is chosen to pin that exact matcher: lazy title, at least
// one character, brackets allowed inside, and no match across a newline.
const cases: LinkRangeCase[] = [
  { name: 'empty string', text: '', want: [] },
  { name: 'plain text', text: 'Hello world', want: [] },
  {
    name: 'single link',
    text: '[[A]]',
    want: [{ from: 0, to: 5, title: 'A' }],
  },
  {
    name: 'link after leading text',
    text: 'See [[Other Note]] tomorrow',
    want: [{ from: 4, to: 18, title: 'Other Note' }],
  },
  {
    name: 'two links',
    text: '[[A]] and [[B]]',
    want: [
      { from: 0, to: 5, title: 'A' },
      { from: 10, to: 15, title: 'B' },
    ],
  },
  { name: 'lone opener', text: '[[', want: [] },
  { name: 'unterminated link', text: '[[A', want: [] },
  { name: 'empty title needs at least one character', text: '[[]]', want: [] },
  {
    name: 'trailing brackets stay outside the match',
    text: '[[A]]]]',
    want: [{ from: 0, to: 5, title: 'A' }],
  },
  {
    name: 'nested open bracket is part of the title',
    text: '[[[draft]]]',
    want: [{ from: 0, to: 10, title: '[draft' }],
  },
  {
    name: 'single brackets inside the title',
    text: '[[A [B] C]]',
    want: [{ from: 0, to: 11, title: 'A [B] C' }],
  },
  {
    name: 'adjacent links',
    text: '[[A]][[B]]',
    want: [
      { from: 0, to: 5, title: 'A' },
      { from: 5, to: 10, title: 'B' },
    ],
  },
  {
    name: 'a closing pair inside the title ends the match lazily',
    text: '[[A]]B]]',
    want: [{ from: 0, to: 5, title: 'A' }],
  },
  {
    name: 'interleaved brackets',
    text: '[[A][B]]',
    want: [{ from: 0, to: 8, title: 'A][B' }],
  },
  {
    name: 'an unmatched open bracket inside the title',
    text: '[[A [B]]',
    want: [{ from: 0, to: 8, title: 'A [B' }],
  },
  { name: 'single brackets alone do not match', text: '[A] ]]', want: [] },
  {
    name: 'whitespace is a valid title character',
    text: '[[ ]]',
    want: [{ from: 0, to: 5, title: ' ' }],
  },
  {
    name: 'raw title keeps surrounding whitespace for callers to trim',
    text: '[[ A ]]',
    want: [{ from: 0, to: 7, title: ' A ' }],
  },
  {
    name: 'multiline text without links',
    text: 'line one\nline two',
    want: [],
  },
  {
    name: 'link on a later line',
    text: 'line one\n[[A]]',
    want: [{ from: 9, to: 14, title: 'A' }],
  },
  { name: 'dot does not cross a newline', text: '[[A\nB]]', want: [] },
  {
    name: 'dot does not cross a carriage return (Go would match)',
    text: '[[A\rB]]',
    want: [],
  },
  {
    name: 'dot does not cross a line separator (Go would match)',
    text: '[[A\u2028B]]',
    want: [],
  },
  {
    name: 'dot does not cross a paragraph separator (Go would match)',
    text: '[[A\u2029B]]',
    want: [],
  },
  {
    name: 'astral characters count as two UTF-16 code units in the title',
    text: '[[Café 📝]]',
    want: [{ from: 0, to: 11, title: 'Café 📝' }],
  },
  {
    name: 'astral prefix shifts the offsets',
    text: '📝 [[A]]',
    want: [{ from: 3, to: 8, title: 'A' }],
  },
]

describe('findLinkRanges', () => {
  for (const tc of cases) {
    it(tc.name, () => {
      expect(findLinkRanges(tc.text)).toEqual(tc.want)
    })
  }

  it('matches every span the whole string contains', () => {
    const text = '[[A]][[B]][[C]]'
    const ranges = findLinkRanges(text)
    expect(ranges.map((r) => text.slice(r.from, r.to))).toEqual([
      '[[A]]',
      '[[B]]',
      '[[C]]',
    ])
    expect(ranges.map((r) => r.title)).toEqual(['A', 'B', 'C'])
  })
})
