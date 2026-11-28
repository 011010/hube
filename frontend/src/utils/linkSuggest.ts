import type { NoteTitleEntry } from './linkTitles'

/** How many titles the `[[` dropdown offers at once. */
export const NOTE_TITLE_LIMIT = 20

/**
 * A title this helper can offer for insertion. Brackets cannot be represented
 * inside `[[Title]]` (the suggestion trigger splits at `[[`, and `]]` closes
 * the link early), and line separators never appear in a ProseMirror text
 * node. Offering them would insert text the decoration can never resolve.
 */
function isInsertableTitle(title: string): boolean {
  return (
    !title.includes('[[') &&
    !title.includes(']]') &&
    !title.includes('\n') &&
    !title.includes('\r')
  )
}

/**
 * Ranks note titles for the `[[` autocomplete.
 *
 * Matching is a case-insensitive substring test on the title. Prefix matches
 * come first so typing the beginning of a title feels like completion, then
 * the rest sorts alphabetically. The query is trimmed because a typed space
 * at the end of `[[My proj ` should not hide `My project`; an empty query
 * lists the first `limit` titles alphabetically.
 *
 * Duplicate titles collapse to the last entry, matching `buildTitleMap`'s
 * last-wins resolution: both rows would insert the same `[[Title]]` and
 * resolve to the same note.
 */
export function filterNoteTitles(
  notes: NoteTitleEntry[],
  query: string,
  limit = NOTE_TITLE_LIMIT,
): NoteTitleEntry[] {
  if (limit <= 0) return []

  const byTitle = new Map<string, NoteTitleEntry>()
  for (const note of notes) {
    if (isInsertableTitle(note.title)) byTitle.set(note.title, note)
  }

  const needle = query.trim().toLowerCase()
  const matches: { note: NoteTitleEntry; isPrefix: boolean }[] = []

  for (const note of byTitle.values()) {
    if (!needle) {
      matches.push({ note, isPrefix: false })
      continue
    }
    const index = note.title.toLowerCase().indexOf(needle)
    if (index !== -1) matches.push({ note, isPrefix: index === 0 })
  }

  matches.sort((a, b) => {
    if (a.isPrefix !== b.isPrefix) return a.isPrefix ? -1 : 1
    return a.note.title.localeCompare(b.note.title)
  })

  return matches.slice(0, limit).map(({ note }) => note)
}
