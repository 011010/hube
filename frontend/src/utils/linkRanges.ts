/**
 * Ranges of `[[...]]` spans in a plain-text string, in string offsets
 * (UTF-16 code units — the same units ProseMirror uses for positions).
 *
 * The matcher mirrors the Go backend's `regexp.MustCompile(`\[\[(.+?)\]\]`)`
 * exactly:
 * - lazy title, so the first `]]` closes the span;
 * - at least one title character (`[[]]` never matches);
 * - brackets are ordinary characters inside the title
 *   (`[[[draft]]]` yields the title `[draft`);
 * - `.` does not cross a newline, matching Go's dot.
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
