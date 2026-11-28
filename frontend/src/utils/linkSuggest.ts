import type { NoteTitleEntry } from './linkTitles'

/** How many titles the `[[` dropdown offers at once. */
export const NOTE_TITLE_LIMIT = 20

/**
 * Ranks note titles for the `[[` autocomplete.
 *
 * Matching is a case-insensitive substring test on the title. Prefix matches
 * come first so typing the beginning of a title feels like completion, then
 * the rest sorts alphabetically. The query is trimmed because a typed space
 * at the end of `[[My proj ` should not hide `My project`; an empty query
 * lists the first `limit` titles alphabetically.
 */
export function filterNoteTitles(
  notes: NoteTitleEntry[],
  query: string,
  limit = NOTE_TITLE_LIMIT,
): NoteTitleEntry[] {
  if (limit <= 0) return []

  const needle = query.trim().toLowerCase()
  const matches: { note: NoteTitleEntry; isPrefix: boolean }[] = []

  for (const note of notes) {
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
