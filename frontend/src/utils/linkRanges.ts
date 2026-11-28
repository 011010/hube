/**
 * Ranges of `[[...]]` spans in a plain-text string, in string offsets
 * (UTF-16 code units — the same units ProseMirror uses for positions).
 *
 * The matcher has the same shape as the Go backend's
 * `regexp.MustCompile(`\[\[(.+?)\]\]`)`:
 * - lazy title, so the first `]]` closes the span;
 * - at least one title character (`[[]]` never matches);
 * - brackets are ordinary characters inside the title
 *   (`[[[draft]]]` yields the title `[draft`).
 *
 * One deliberate JavaScript caveat: Go's dot excludes only `\n`, while
 * JavaScript's dot also excludes `\r`, U+2028 and U+2029. A title containing
 * those separator characters will therefore not decorate even though Go would
 * match it. ProseMirror text nodes do not contain them in practice, and the
 * tests pin the JavaScript behavior.
 *
 * `title` is the raw capture between the brackets. Callers that resolve it to
 * a note must trim it first, because the backend's `extractLinks` trims titles
 * before looking them up.
 */
export interface LinkRange {
  from: number
  to: number
  title: string
}

export function findLinkRanges(text: string): LinkRange[] {
  const ranges: LinkRange[] = []
  // A fresh regex per call keeps `lastIndex` from leaking between calls.
  for (const match of text.matchAll(/\[\[(.+?)\]\]/g)) {
    const from = match.index ?? 0
    ranges.push({
      from,
      to: from + match[0].length,
      title: match[1],
    })
  }
  return ranges
}
