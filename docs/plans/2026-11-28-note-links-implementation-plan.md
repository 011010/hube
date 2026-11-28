# Note Links Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Close the wikilink loop: `[[` autocomplete in the block editor, visual decorations over `[[Title]]` spans (clickable when resolved), and a backlinks endpoint + panel that also catches mentions written before their target existed.

**Architecture:** Links stay PLAIN TEXT in the blocks JSON — no schema change, `extractLinks`/`storeLinks`/graph untouched. Styling comes from ProseMirror decorations (view-only). The backend unions resolved `note_links` with a `LIKE` scan over the `content` column. One new frontend dependency: `@tiptap/suggestion`.

**Tech Stack:** Go 1.26 (Chi, sqlx), React 19, TipTap 3.27 + `@tiptap/suggestion`, vitest for pure utils.

**Design doc:** `docs/plans/2026-11-28-note-links-design.md`

---

### Task 1: Domain type, repository query, snippet helper

**Files:**
- Modify: `backend/internal/domain/note/repository.go`
- Modify: `backend/internal/domain/note/entity.go` (or a new `backlink.go` in the domain package)
- Modify: `backend/internal/infrastructure/sqlite/note_repo.go`
- Modify: `backend/internal/application/note/service_test.go` (mock stub only — the interface grows)
- Test: `backend/internal/infrastructure/sqlite/note_repo_test.go`

**Domain:**

```go
// Backlink is a note that references the target note, either through a
// resolved note_links row or a plain-text mention in its content.
type Backlink struct {
	NoteID   string `json:"note_id" db:"note_id"`
	Title    string `json:"title"    db:"title"`
	Snippet  string `json:"snippet"`
	Resolved bool   `json:"resolved"`
}
```

**Repository interface addition:**

```go
// FindBacklinks returns the notes that reference the given note: rows in
// note_links targeting it (resolved: true), plus notes whose content mentions
// "[[<title>]]" but have no note_links row (resolved: false). Deduped by
// note id with resolved winning; self-references excluded.
FindBacklinks(ctx context.Context, noteID string) ([]Backlink, error)
```

**Implementation sketch (sqlite):**

1. Load the target note (`id`, `title`) — missing note → `nil, nil` (the
   house `FindByID` contract; the service maps it to 404).
2. Resolved set:

```sql
SELECT l.note_id, n.title, n.content
FROM note_links l JOIN notes n ON n.id = l.note_id
WHERE l.target_note_id = ?
ORDER BY n.title
```

3. Mention scan (catches links written before the target existed —
   `storeLinks` drops unresolved references at write time):

```sql
SELECT id, title, content FROM notes
WHERE id != ? AND content LIKE ? ESCAPE '\'
ORDER BY title
```

   with the pattern `%[[` + escaped title + `]]%`. Escape only `%` and `_`
   (brackets are not LIKE wildcards in SQLite). Case-insensitivity is a
   feature: it surfaces near-miss links as mentions.
4. Merge in Go into `map[string]note.Backlink`: resolved entries first with
   `Resolved: true`; mentions only added when the id is absent. Order the
   result: resolved first, then mentions, each group by title.
5. `snippet`: a pure helper over the source note's plain-text `content`:

```go
// linkSnippet returns up to 80 runes on each side of the first
// case-insensitive occurrence of "[[<title>]]" in content, ellipsized.
func linkSnippet(content, title string) string
```

   Not found (should not happen for mentions; resolved rows always find
   their own mention — but titles may have been renamed) → return the
   ellipsized head of the content. Never panics, bounded output.

**Tests (table-driven, following the existing property tests' style):**
resolved-only; mention-only (target created after the source was written);
both with dedupe (a note in `note_links` AND matching the LIKE → one entry,
`resolved: true`); self-exclusion; a title containing `%` and `_` (escaped,
no false positives — prove it with a decoy note that would match unescaped);
case-insensitive mention (`[[target title]]` vs `Target Title`); snippet
bounds (mention at the start/end of content; content shorter than the window;
multi-byte runes); snippet fallback when the mention text no longer matches
(renamed target). Plus the `mockRepo` stub so the suite compiles.

**Verify:**

```bash
cd backend && go test ./... -count=1 && go vet ./... && gofmt -l ./internal
```

**Commit:** `feat(notes): find backlinks and mentions`

---

### Task 2: Service and endpoint

**Files:**
- Modify: `backend/internal/application/note/service.go`
- Modify: `backend/internal/infrastructure/http/handler/note.go`
- Test: `backend/internal/infrastructure/http/handler/note_test.go`

**Service:** pass-through `Backlinks(ctx, id) ([]note.Backlink, error)` — `nil, nil` when the note does not exist (mirror `Get`).

**Route:** `r.Get("/{id}/backlinks", h.getBacklinks)` (fits the existing subroute pattern; static `backlinks` cannot collide with `/{id}`).

**Handler:** 404 when nil; 200 with the list, always `[]` (never `null`).

**Handler tests:**
- Note A references `[[B]]` (blocks JSON with the wikilink), note B exists → B's backlinks list A with `resolved: true` and a snippet.
- Mention-before-target: create note C with `[[D]]`, THEN create D → D's backlinks list C with `resolved: false`.
- Missing note → 404.
- Empty → `[]`.
- A note in both sources → one entry, `resolved: true`.

**Verify:**

```bash
cd backend && go test ./... -count=1 && go vet ./... && gofmt -l ./internal
```

**Commit:** `feat(notes): expose note backlinks`

---

### Task 3: Link decorations (pure range finder + TipTap extension)

**Files:**
- Create: `frontend/src/utils/linkRanges.ts`
- Test: `frontend/src/utils/linkRanges.test.ts`
- Create: `frontend/src/components/organisms/BlockEditor/extensions/noteLinkDecorations.ts`
- Modify: `frontend/src/components/organisms/BlockEditor.tsx`

**`findLinkRanges` contract (pure, tested first):**

```ts
// Ranges of `[[...]]` spans inside a text string, in character offsets.
export interface LinkRange { from: number; to: number; title: string }
export function findLinkRanges(text: string): LinkRange[]
```

Rules: non-greedy `\[\[([^\[\]]+?)\]\]`; empty `[[ ]]` titles excluded;
unterminated `[[` not matched; nested/adjacent brackets behave like the
backend's `\[\[(.+?)\]\]` (verify parity against the Go regex with the
cases: `[[A]]`, `[[A]] and [[B]]`, `[[`, `[[A`, `[[]]`, `[[A]]]]`).

**Decoration extension:**

- A TipTap extension adding a ProseMirror plugin with a decoration plugin
  key: walk text nodes of each doc change, emit inline decorations over each
  `findLinkRanges` hit.
- Styling via a CSS class the extension registers (`note-link` /
  `note-link--unresolved`), using the app's Tailwind tokens visually (the
  extension adds classes; the styles live in the extension's injected CSS or
  the component — match how `BlockEditor` styles task lists today).
- Resolved vs unresolved resolved against the `availableNotes` prop (title →
  id map).
- Click: the plugin implements `handleClick` over a resolved decoration's
  range → `props.onOpenNote(id)`; unresolved clicks are no-ops. ProseMirror
  has no `handleMouseDown` plugin prop (the design draft said
  `handleMouseDown`); `handleClick` provides the same `(view, pos, event)`
  contract. Cursor placement still works (the handler returns false unless a
  resolved link span is hit).
- Recompute on prop changes (title list identity).

**`BlockEditor` props grow:** `availableNotes?: { id: string; title: string }[]`, `onOpenNote?: (id: string) => void`. When `availableNotes` is undefined, the extension still decorates (all unresolved) but never opens.

**Pin the core guarantee:** a test (vitest, pure) that decorations are
view-only — the util consumes plain text and the extension only reads
`editor.state.doc`; plus a manual check in the task report that
`editor.getJSON()` is byte-identical after decoration (verified via a scratch
run, documented in the report; no DOM test infra exists in the repo).

**Verify:**

```bash
cd frontend && pnpm vitest run src/utils/linkRanges.test.ts && pnpm run build && pnpm run lint
```

**Commit:** `feat(notes): decorate wikilinks in the editor`

---

### Task 4: `[[` autocomplete

**Files:**
- Modify: `frontend/package.json` (ONE new dependency: `@tiptap/suggestion@^3.27.3`)
- Create: `frontend/src/components/organisms/BlockEditor/extensions/noteLinkSuggest.tsx` (extension + config)
- Create: `frontend/src/components/organisms/BlockEditor/SuggestionDropdown.tsx`
- Modify: `frontend/src/components/organisms/BlockEditor.tsx`
- Modify: `frontend/src/hooks/useNotes.ts` (add `useNoteTitles`)

**Dependency:** `pnpm add @tiptap/suggestion@^3.27.3`. Verify against the
installed source whether the trigger matcher supports a multi-char/regex
`\[\[` pattern; if only single-char triggers work, use the custom `RegExp`
matcher route the utility provides. Report what you found. A hand-rolled
plugin is NOT the fallback.

**`useNoteTitles(enabled = true)`:** query over the existing list endpoint,
select `id`+`title` only, enabled while the editor is mounted (the panel
passes the data down as `availableNotes` — reuse it, do not add a second
query). The `enabled` parameter defaults to `true`; `NoteEditorPanel` calls
`useNoteTitles()` with no argument.

**Suggestion config:**

- Items: all note titles, filtered case-insensitively on the query, capped at
  20, sorted by title.
- `command`: insert the plain text `[[<title>]]` replacing the trigger range
  (the suggestion utility gives you the range). The inserted span then picks
  up the Task 3 decoration automatically.
- Disabled inside code blocks (check the resolved block type in `items` —
  return an empty list when the cursor is in `codeBlock`).
- The dropdown: a portal-free absolutely positioned panel at the
  `clientRect` the utility provides; `role="listbox"` with `role="option"`
  rows (`aria-selected` on the active one); `onKeyDown` handles
  ArrowUp/ArrowDown/Enter/Escape per the suggestion contract; the active row
  scrolls into view. Reuse `FIELD_CLASS`-adjacent Tailwind tokens for visual
  consistency. Unresolved indicator: rows may show a muted "new" hint? No —
  v1 lists only existing titles; creating from a dangling link is a
  follow-up.

**Integration:** register the extension in `BlockEditor`'s `extensions` array
unconditionally, like the decorations extension. A `getEnabled` getter gates
it on `availableNotes !== undefined`: titles that arrive after mount enable
the dropdown without recreating the editor, and a host that never opts in
stays inactive. (The original plan skipped registration when undefined; that
would recreate the editor when the first titles query resolved.)

**Verify:**

```bash
cd frontend && pnpm run build && pnpm run lint && pnpm run test
```

**Commit:** `feat(notes): autocomplete wikilink titles`

---

### Task 5: Backlinks panel

**Files:**
- Modify: `frontend/src/hooks/useNotes.ts` (add `useBacklinks`)
- Create: `frontend/src/components/molecules/BacklinksPanel.tsx`
- Modify: `frontend/src/components/organisms/NoteEditorPanel.tsx`
- Modify: `frontend/src/pages/Notes/index.tsx`

**`useBacklinks(noteId)`:** `useQuery` keyed `['note', noteId, 'backlinks']`
(the `['note', id]` prefix invalidation from the note-save mutations already
covers it — verify by reading `useNotes.ts`'s invalidations; add an explicit
invalidate in the update flow only if the prefix does not match).

**`BacklinksPanel`:** collapsible section titled `Backlinks (N)` under the
properties panel. Rows: title (font-medium), snippet (one-line clamp,
muted), badge `link`/`mention` from `resolved`. Click → `onOpenNote(id)`.
Empty → renders nothing. `aria-expanded` on the toggle; the count is
announced via the header text.

**Wiring:** `NoteEditorPanel` gains `onOpenNote?: (id: string) => void` and
`availableNotes` already flows from Task 3/4 via props; `Notes/index.tsx`
implements `onOpenNote` with the same selection path the clip modal uses
(`setSelectedNoteId(id)` — the `useNote` fallback already covers notes
outside the current view).

**Verify:**

```bash
cd frontend && pnpm run build && pnpm run lint && pnpm run test
```

**Commit:** `feat(notes): show backlinks in the editor`

---

### Task 6: Verification

1. Full suites: backend (`go test ./... -count=1`, vet, gofmt), frontend
   (build, lint, vitest).
2. E2E on a DB copy (bearer token; loopback API):
   - Create note A with blocks containing `[[B Title]]`; create `B Title`
     after → B's `/backlinks` lists A as `resolved: true` with a snippet.
   - Mention-before-target: create note C with `[[D]]`, then D → D lists C
     as `resolved: false`.
   - Rename target: rename D (title change) → D's panel shows the OLD title's
     mentions gone (documented limitation, verify behavior) — just assert
     the endpoint stays consistent.
   - Self-link: a note referencing itself → not listed.
   - Check `lsof` for port squatters before trusting health probes.
3. Acceptance walk of the six design criteria (static trace for the UI ones —
   no browser infra; the E2E covers the backend paths).

---

## Out of Scope

Alias syntax `[[A|b]]`; rename cascade; create-from-dangling-link; a
title-index endpoint; outgoing-links panel.
