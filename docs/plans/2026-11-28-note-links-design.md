# Note Links: Backlinks and `[[` Autocomplete Design

Date: 2026-11-28
Status: Implemented on feat/note-links

## Overview

Close the wikilink loop in hube: typing `[[` in the block editor offers note
titles, inserted `[[Title]]` links are visually distinguished (and clickable
when they resolve), and every note shows who links to it. The plumbing already
exists — `storeLinks` resolves `[[Title]]` references into `note_links` on
every save, and the graph view renders them — but nothing surfaces the links
where thinking happens: the editor. The original hube-enhancement design
listed "Graph view + backlinks"; the graph shipped, the backlinks did not.

## Core decision: links stay plain text

`[[Title]]` remains ordinary text in the TipTap document. No new node or mark,
no schema change, nothing touches how blocks are stored. Two reasons:

1. `extractLinks` greps the raw blocks JSON for `\[\[(.+?)\]\]`. A custom link
   node would remove the text from that grep and silently break `note_links`.
2. Visual affordance does not require a schema change: ProseMirror
   **decorations** overlay styling on text ranges without altering the
   document. The stored JSON is byte-identical with or without them.

Everything else in this design hangs off that choice.

## Feature 1: `[[` autocomplete

- New dependency: `@tiptap/suggestion` pinned to the installed TipTap family
  (`^3.27.3`). It is the official, purpose-built utility for mention-style
  dropdowns (filtering, arrow-key navigation, enter/escape, replacing the
  trigger text). Hand-rolling the trigger machinery is the alternative and is
  explicitly rejected: it is ~300 lines of fiddly ProseMirror plugin state
  that review rounds have shown to be error-prone.
- Trigger: `[[`. The implementer verifies multi-char trigger support against
  the installed `@tiptap/suggestion` version; if it only supports single-char
  triggers, the documented fallback is a custom `RegExp` matcher for `\[\[`
  (the utility accepts one) — not a hand-rolled plugin.
- Items: note titles from a full-vault query (`useNoteTitles`), enabled while
  the editor is open. Folder-agnostic — a link must resolve regardless of what
  the sidebar shows. At personal scale the existing list endpoint suffices; a
  lightweight title index is a follow-up.
- Insertion: plain text `[[Title]]`. No alias syntax in v1 — `[[A|b]]` would
  store `A|b` as the target and never resolve (documented limitation).
- Disabled inside code blocks.

## Feature 2: link decorations

- A small TipTap extension decorates every `[[...]]` text range:
  - **Resolved** (a note with that title exists): accent-colored, clickable —
    opens the note via a callback.
  - **Unresolved**: muted/dashed styling, not clickable.
- Range finding is a pure function (`findLinkRanges(text)`) extracted to a
  util with vitest tests — the repo's convention is testing pure utils.
- Decoration styling re-computes when titles change (a rename flips a link
  from resolved to unresolved and back).

## Feature 3: backlinks endpoint

```
GET /api/v1/notes/{id}/backlinks
→ [{ "note_id": "...", "title": "...", "snippet": "...", "resolved": true }]
```

Two sources, unioned and deduped by `note_id` (resolved wins):

1. **Resolved links**: `note_links WHERE target_note_id = ?` joined to `notes`
   for the title.
2. **Mentions**: a Go-side Unicode case-fold scan over the `content` of every
   other note. The needle is `[[<title>]]` lowercased with `unicode.ToLower`
   and the haystack is folded the same way before matching (`indexFold`). This
   closes a real correctness gap: `storeLinks` drops references whose target
   does not exist *at write time*. Write `[[Future]]` today, create "Future"
   tomorrow, and `note_links` never records the link — but the mention scan
   finds it. Case-insensitivity is a feature here: it surfaces near-miss
   links as `resolved: false`. `LIKE` was rejected because SQLite folds ASCII
   only (`[[école]]` would miss `École`); the scan is the same full-table read
   either way, so folding all of Unicode costs nothing extra.

Details:

- The scan reads the `content` column (plain text derived from blocks on every
  save), not the blocks JSON.
- The needle is exact — `[[` + title + `]]`, no whitespace padding — so a
  padded link (`[[ Target ]]`) is only found once `note_links` resolves it.
  Decorations trim and resolve the padded form; see Known Limitations.
- No SQL pattern escaping is needed: matching is a plain substring scan in Go,
  so `%` and `_` in a title are literal.
- Snippet: up to 80 characters on each side of the first `[[title]]`
  occurrence, ellipsized. Pure helper, table-tested.
- Excludes self-links (`storeLinks` already skips them; the scan repeats the
  guard).
- Repository method `FindBacklinks(ctx, noteID) ([]note.Backlink, error)`;
  service pass-through; `404` with `note not found` for a missing note. Adds
  `014_note_links_target_index.sql` (an index on `note_links.target_note_id`)
  to keep the resolved query cheap; no table or column changes.

## Feature 4: backlinks panel

- In `NoteEditorPanel`, below the properties panel: a collapsible
  "Backlinks (N)" section. Each row shows the linking note's title, a clamped
  snippet, and a badge distinguishing links (`resolved: true`) from mentions
  (`resolved: false`).
- Clicking a row opens that note (`onOpenNote(noteId)` wired in the Notes
  page — the same selection path the clip modal uses).
- Collapsed by default when empty; the count appears only when non-zero.
- Data via `useBacklinks(noteId)`, invalidated after the note's autosave (a
  save re-runs `storeLinks`, which can change other notes' backlink state —
  the query key is per-note so the cost is one refetch).

## Testing

- Backend, table-driven: `FindBacklinks` (resolved-only, mention-only, both,
  dedupe, self-exclusion, `%`/`_` escaping, snippet bounds and truncation,
  missing note → 404 at the handler).
- Frontend: `findLinkRanges` unit tests (plain text, multiple links,
  unterminated `[[`, inside-word, unicode boundaries).
- The decoration layer is view-only — pin with a unit test that decorated
  ranges never feed back into editor content (`editor.getJSON()` unchanged
  before/after decoration).

## Acceptance Criteria

1. Type `[[` in the editor → dropdown with titles, filtered as you type;
   Enter inserts `[[Title]]` and the span is styled resolved.
2. Type `[[Does Not Exist]]` → unresolved styling; nothing appears in any
   backlinks panel.
3. Note A links to note B → B's Backlinks panel lists A with a snippet;
   clicking A opens it.
4. Write `[[Target]]` in note C before Target exists, then create Target →
   Target's panel lists C as a mention, without any edit to C.
5. Saving a note refreshes backlink state without a manual reload.
6. Decorations never change the stored blocks (byte-identical).

## Non-Goals

- Alias syntax `[[Title|display]]`.
- Rename cascade (renaming a note leaves old `[[OldTitle]]` references
  unresolved — Obsidian's `alwaysUpdateLinks` behavior is a follow-up).
- Unresolved-link auto-creation ("create note from dangling link").
- A lightweight title-index endpoint.
- Outgoing-links panel (the graph already shows it).

## Known Limitations

- Mention matching is whitespace-sensitive: a padded link (`[[ Target ]]`)
  trims and resolves in the editor, but the mention needle is the exact
  `[[Target]]`, so the padded form is not found by the mention scan. It still
  appears in backlinks once `note_links` has a row for it.
- Decorations and the `[[` autocomplete skip code blocks: a wikilink inside a
  fence stays literal.

## Follow-Ups

1. Rename cascade rewriting `[[OldTitle]]` references on note rename.
2. Alias support (split on `|` in `extractLinks`).
3. "Create from dangling link" affordance on unresolved decorations.
4. Backlinks on the kanban card / table row hover.
5. Duplicate note titles are allowed by the schema, so a mention of a shared
   title appears on every note with that title — a pre-existing data-model gap
   surfaced by backlinks.
