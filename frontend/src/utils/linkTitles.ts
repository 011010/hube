import type { Note } from '../types'

/** The slice of a note the decoration layer needs. */
export type NoteTitleEntry = Pick<Note, 'id' | 'title'>

/**
 * Converts the optional note list into the title map consumed by the
 * decoration plugin. `undefined` (the editor host did not opt in) returns
 * `null`, which disables decorations; an empty list returns a real empty map,
 * meaning decorations are enabled but every link stays unresolved.
 *
 * Titles are not unique in the backend, so the last note with a given title
 * wins.
 */
export function buildTitleMap(
  notes: NoteTitleEntry[] | undefined,
): Map<string, string> | null {
  if (!notes) return null

  const map = new Map<string, string>()
  for (const note of notes) map.set(note.title, note.id)
  return map
}

/**
 * Compares two title maps by value. `null` only equals `null`: disabled is
 * distinct from enabled with no titles, even though both map to no resolved
 * links.
 */
export function sameTitleMap(
  a: Map<string, string> | null,
  b: Map<string, string> | null,
): boolean {
  if (!a || !b) return a === b
  if (a.size !== b.size) return false
  for (const [title, id] of a) {
    if (b.get(title) !== id) return false
  }
  return true
}
