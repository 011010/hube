# Legacy Note Markdown Backfill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert notes that still hold raw Markdown in `content` into TipTap `blocks` once at startup, without touching `content` or `updated_at`.

**Architecture:** A repository query finds notes with empty blocks and visible content; the application service converts each with the existing `MarkdownToBlocks` converter; a repository write stores the blocks and refreshes `note_links`. `main.go` runs the backfill before the HTTP server starts and logs the result.

**Tech Stack:** Go 1.26, Chi, SQLite (`sqlx` + `modernc.org/sqlite`), React 19 (docs only).

**Spec:** `docs/plans/2026-12-07-note-legacy-markdown-design.md`

## Global Constraints

- No schema migration and no HTTP API change.
- A legacy note has blocks empty after `strings.TrimSpace` and content non-empty
  after the same trim. The SQL candidate prefilter is `instr(blocks, '{') = 0`.
- `content` and `updated_at` must not change during the backfill.
- The backfill must be idempotent: a second run over the same data migrates zero notes.
- A per-note conversion or write failure is logged and skipped; the batch continues.
- A concurrent save that already wrote valid blocks wins: `BackfillBlocks`
  returns `note.ErrNotLegacy` and the service skips it without logging an error.
- A startup backfill failure is a warning, never a fatal error.
- Run `cd backend && go test ./...` and `go vet ./...` before declaring the backend done.
- Conventional commits only; no AI attribution.

## Review Focus

- **Whitespace-only `blocks`:** must be treated as empty, not as valid JSON.
- **Whitespace-only `content`:** must not be migrated or written.
- **Wikilinks in legacy content:** backlinks must resolve after the backfill, not only after a manual save.
- **`updated_at`:** a migrated note must not jump to the top of recently-updated lists.
- **One bad note:** a conversion or write failure must not abort the batch or block startup.

---

### Task 1: Repository legacy detection and backfill write

**Files:**
- Modify: `backend/internal/domain/note/repository.go:5-25`
- Modify: `backend/internal/infrastructure/sqlite/note_repo.go`
- Test: `backend/internal/infrastructure/sqlite/note_repo_test.go`
- Modify: `backend/internal/application/note/service_test.go:18-80` (interface stubs only)

**Interfaces:**
- Consumes: `note.Note`, `note.Repository`, the existing `storeLinks` helper.
- Produces:
  - `FindLegacyBlocks(ctx context.Context) ([]note.Note, error)`
  - `BackfillBlocks(ctx context.Context, noteID, blocks string) error`

- [ ] **Step 1: Write the failing repository test**

Append to `backend/internal/infrastructure/sqlite/note_repo_test.go`:

```go
func TestNoteRepo_LegacyBlocksBackfill(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	target := &note.Note{Title: "Target Note", Status: note.StatusDraft}
	if err := repo.Create(ctx, target); err != nil {
		t.Fatalf("create target: %v", err)
	}

	legacy := &note.Note{
		Title:   "Legacy Note",
		Content: "# Legacy\n\nSee [[Target Note]]",
		Status:  note.StatusDraft,
	}
	if err := repo.Create(ctx, legacy); err != nil {
		t.Fatalf("create legacy: %v", err)
	}

	// A whitespace-only blocks value reaches the database only outside the
	// normal create/update path (those reject malformed JSON). It must still
	// count as legacy.
	now := time.Now()
	if _, err := db.ExecContext(ctx,
		`INSERT INTO notes (id,title,content,blocks,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
		"whitespace", "Whitespace Blocks", "plain text", "   ", note.StatusDraft, now, now,
	); err != nil {
		t.Fatalf("insert whitespace-blocks note: %v", err)
	}

	empty := &note.Note{Title: "Empty Note", Content: "   ", Status: note.StatusDraft}
	if err := repo.Create(ctx, empty); err != nil {
		t.Fatalf("create empty: %v", err)
	}

	currentBlocks := `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"already blocks"}]}]}`
	current := &note.Note{Title: "Current Note", Blocks: currentBlocks, Status: note.StatusDraft}
	if err := repo.Create(ctx, current); err != nil {
		t.Fatalf("create current: %v", err)
	}

	before, err := repo.FindByID(ctx, legacy.ID)
	if err != nil || before == nil {
		t.Fatalf("find legacy before: %v", err)
	}

	legacyNotes, err := repo.FindLegacyBlocks(ctx)
	if err != nil {
		t.Fatalf("find legacy blocks: %v", err)
	}
	if len(legacyNotes) != 2 {
		t.Fatalf("legacy notes = %d, want 2 (legacy + whitespace)", len(legacyNotes))
	}
	gotIDs := map[string]bool{}
	for _, n := range legacyNotes {
		gotIDs[n.ID] = true
	}
	if !gotIDs[legacy.ID] || !gotIDs["whitespace"] {
		t.Fatalf("legacy ids = %+v, want legacy and whitespace", gotIDs)
	}

	converted := `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[Target Note]]"}]}]}`
	if err := repo.BackfillBlocks(ctx, legacy.ID, converted); err != nil {
		t.Fatalf("backfill blocks: %v", err)
	}

	after, err := repo.FindByID(ctx, legacy.ID)
	if err != nil || after == nil {
		t.Fatalf("find legacy after: %v", err)
	}
	if after.Blocks != converted {
		t.Errorf("blocks = %q, want %q", after.Blocks, converted)
	}
	if after.Content != before.Content {
		t.Errorf("content changed: got %q, want %q", after.Content, before.Content)
	}
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Errorf("updated_at changed: got %v, want %v", after.UpdatedAt, before.UpdatedAt)
	}

	links, err := repo.FindAllLinks(ctx)
	if err != nil {
		t.Fatalf("find links: %v", err)
	}
	if len(links) != 1 || links[0].NoteID != legacy.ID || links[0].TargetNoteID != target.ID {
		t.Fatalf("links = %+v, want legacy -> target", links)
	}

	remaining, err := repo.FindLegacyBlocks(ctx)
	if err != nil {
		t.Fatalf("find legacy after backfill: %v", err)
	}
	if len(remaining) != 1 || remaining[0].ID != "whitespace" {
		t.Fatalf("remaining = %+v, want only whitespace note", remaining)
	}

	if err := repo.BackfillBlocks(ctx, "whitespace", converted); err != nil {
		t.Fatalf("backfill whitespace: %v", err)
	}
	remaining, err = repo.FindLegacyBlocks(ctx)
	if err != nil {
		t.Fatalf("find legacy after second backfill: %v", err)
	}
	if len(remaining) != 0 {
		t.Fatalf("remaining after second backfill = %+v, want none", remaining)
	}

	currentAfter, err := repo.FindByID(ctx, current.ID)
	if err != nil || currentAfter == nil {
		t.Fatalf("find current: %v", err)
	}
	if currentAfter.Blocks != currentBlocks {
		t.Errorf("current note blocks changed: %q", currentAfter.Blocks)
	}
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && go test ./internal/infrastructure/sqlite/ -run TestNoteRepo_LegacyBlocksBackfill -v`

Expected: FAIL to compile with `repo.FindLegacyBlocks undefined` (and the interface does not yet declare it).

- [ ] **Step 3: Implement the repository contract and SQLite methods**

In `backend/internal/domain/note/repository.go`, add to `Repository`:

```go
// FindLegacyBlocks returns notes whose blocks are empty after trimming and
// whose content has visible text. The backfill converts these once at boot.
FindLegacyBlocks(ctx context.Context) ([]Note, error)
// BackfillBlocks stores converted blocks for a legacy note, refreshes its
// wikilinks, and leaves content and updated_at untouched.
BackfillBlocks(ctx context.Context, noteID, blocks string) error
```

In `backend/internal/infrastructure/sqlite/note_repo.go`, add:

```go
func (r *NoteRepo) FindLegacyBlocks(ctx context.Context) ([]note.Note, error) {
	// Valid TipTap documents always contain an object brace; whitespace-only
	// or empty blocks do not. The exact whitespace rule is applied in Go
	// because SQLite's TRIM only strips the characters it is told about.
	var candidates []note.Note
	if err := r.db.SelectContext(ctx, &candidates, `
		SELECT id, title, content, blocks
		FROM notes
		WHERE instr(blocks, '{') = 0
		ORDER BY created_at, id`); err != nil {
		return nil, err
	}
	notes := make([]note.Note, 0, len(candidates))
	for _, n := range candidates {
		if strings.TrimSpace(n.Blocks) != "" || strings.TrimSpace(n.Content) == "" {
			continue
		}
		notes = append(notes, n)
	}
	return notes, nil
}

func (r *NoteRepo) BackfillBlocks(ctx context.Context, noteID, blocks string) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE notes SET blocks=? WHERE id=? AND instr(blocks, '{') = 0`, blocks, noteID)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		return note.ErrNotLegacy
	}
	if err := r.storeLinksWith(ctx, tx, noteID, blocks); err != nil {
		return err
	}
	return tx.Commit()
}
```

Add `ErrNotLegacy` to `backend/internal/domain/note/repository.go`:

```go
var ErrNotLegacy = errors.New("note is no longer legacy")
```

Refactor `storeLinks` so both the normal write path and the backfill can share
it. Keep the existing signature and add a helper that accepts an executor:

```go
func (r *NoteRepo) storeLinks(ctx context.Context, noteID, blocks string) error {
	return r.storeLinksWith(ctx, r.db, noteID, blocks)
}

func (r *NoteRepo) storeLinksWith(ctx context.Context, q sqlx.ExtContext, noteID, blocks string) error {
	// Same body as today, replacing every r.db call with q.
}
```

The `sqlx` import is already present in `note_repo.go`.

Also add tests that pin the review findings:

- A table-driven `TestNoteRepo_FindLegacyBlocks_WhitespaceVariants` covering
  `"\t"`, `"\n"`, `"\r\n"`, and `"\u00a0"` in both `blocks` and `content`.
- `TestExtractLinks` cases for `R\u0026D`, `A \u003c B`, escaped quotes, an
  escaped backslash, and a `[[link]]` placed in node attributes (must be
  ignored).
- `TestNoteRepo_BackfillLegacyBlocks_EndToEnd` using the real service, a
  `R&D` target, a plain target, and a legacy note; assert resolved backlinks,
  unchanged `content`/`updated_at`, and a second run migrating zero.
- `TestNoteRepo_BackfillBlocks_DoesNotOverwriteNewerBlocks`: save valid blocks
  through `Update`, then call `BackfillBlocks` and assert
  `note.ErrNotLegacy` plus unchanged blocks.

In `backend/internal/application/note/service_test.go`, add stubs to `mockRepo` so the package still compiles (Task 2 replaces them with recording behavior):

```go
func (m *mockRepo) FindLegacyBlocks(ctx context.Context) ([]note.Note, error) {
	return nil, nil
}

func (m *mockRepo) BackfillBlocks(ctx context.Context, noteID, blocks string) error {
	return nil
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && go test ./internal/infrastructure/sqlite/ ./internal/application/note/`

Expected: PASS for both packages.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/domain/note/repository.go \
  backend/internal/infrastructure/sqlite/note_repo.go \
  backend/internal/infrastructure/sqlite/note_repo_test.go \
  backend/internal/application/note/service_test.go
git commit -m "feat(notes): add legacy blocks repository backfill"
```

---

### Task 2: Service backfill and startup wiring

**Files:**
- Modify: `backend/internal/application/note/service.go`
- Modify: `backend/internal/application/note/service_test.go`
- Modify: `backend/cmd/api/main.go:64-65`

**Interfaces:**
- Consumes: `FindLegacyBlocks` and `BackfillBlocks` from Task 1; `MarkdownToBlocks`.
- Produces: `func (s *Service) BackfillLegacyBlocks(ctx context.Context) (int, error)`.

- [ ] **Step 1: Write the failing service tests**

In `backend/internal/application/note/service_test.go`, extend `mockRepo` with:

```go
legacyNotes    []note.Note
	findLegacyErr  error
	backfilled     map[string]string
	backfillErrors map[string]error
```

Replace the Task 1 stubs with:

```go
func (m *mockRepo) FindLegacyBlocks(ctx context.Context) ([]note.Note, error) {
	return m.legacyNotes, m.findLegacyErr
}

func (m *mockRepo) BackfillBlocks(ctx context.Context, noteID, blocks string) error {
	if err := m.backfillErrors[noteID]; err != nil {
		return err
	}
	if m.backfilled == nil {
		m.backfilled = map[string]string{}
	}
	m.backfilled[noteID] = blocks
	return nil
}
```

Append the tests (add `encoding/json` to the imports):

```go
func TestService_BackfillLegacyBlocks_ConvertsContent(t *testing.T) {
	content := "# Welcome to hube Notes\n\nThis is your **Markdown** editor.\n\n- Write in the left pane\n- Preview renders on the right\n- FTS5 powers full-text search\n\n```go\nfmt.Println(\"Hello, hube!\")\n```"
	repo := &mockRepo{legacyNotes: []note.Note{{ID: "n1", Content: content}}}
	svc := NewService(repo)

	migrated, err := svc.BackfillLegacyBlocks(context.Background())
	if err != nil {
		t.Fatalf("BackfillLegacyBlocks() error = %v", err)
	}
	if migrated != 1 {
		t.Fatalf("migrated = %d, want 1", migrated)
	}

	blocks, ok := repo.backfilled["n1"]
	if !ok {
		t.Fatal("note n1 was not backfilled")
	}
	if !json.Valid([]byte(blocks)) {
		t.Fatalf("blocks are not valid JSON: %q", blocks)
	}
	for _, want := range []string{`"type":"heading"`, `"type":"bold"`, `"type":"bulletList"`, `"type":"codeBlock"`} {
		if !strings.Contains(blocks, want) {
			t.Errorf("blocks missing %s: %s", want, blocks)
		}
	}
}

func TestService_BackfillLegacyBlocks_NoLegacyNotes(t *testing.T) {
	repo := &mockRepo{}
	migrated, err := NewService(repo).BackfillLegacyBlocks(context.Background())
	if err != nil {
		t.Fatalf("BackfillLegacyBlocks() error = %v", err)
	}
	if migrated != 0 {
		t.Fatalf("migrated = %d, want 0", migrated)
	}
}

func TestService_BackfillLegacyBlocks_ListError(t *testing.T) {
	wantErr := errors.New("list failed")
	repo := &mockRepo{findLegacyErr: wantErr}
	_, err := NewService(repo).BackfillLegacyBlocks(context.Background())
	if !errors.Is(err, wantErr) {
		t.Fatalf("error = %v, want %v", err, wantErr)
	}
}

func TestService_BackfillLegacyBlocks_ContinuesAfterWriteFailure(t *testing.T) {
	repo := &mockRepo{
		legacyNotes: []note.Note{
			{ID: "bad", Content: "# bad"},
			{ID: "good", Content: "# good"},
		},
		backfillErrors: map[string]error{"bad": errors.New("boom")},
	}

	migrated, err := NewService(repo).BackfillLegacyBlocks(context.Background())
	if err != nil {
		t.Fatalf("BackfillLegacyBlocks() error = %v", err)
	}
	if migrated != 1 {
		t.Fatalf("migrated = %d, want 1", migrated)
	}
	if _, ok := repo.backfilled["good"]; !ok {
		t.Error("good note was not backfilled after bad note failed")
	}
}

func TestService_BackfillLegacyBlocks_SkipsNoLongerLegacy(t *testing.T) {
	repo := &mockRepo{
		legacyNotes: []note.Note{
			{ID: "changed", Content: "# raw"},
			{ID: "still", Content: "# raw"},
		},
		backfillErrors: map[string]error{"changed": note.ErrNotLegacy},
	}

	migrated, err := NewService(repo).BackfillLegacyBlocks(context.Background())
	if err != nil {
		t.Fatalf("BackfillLegacyBlocks() error = %v", err)
	}
	if migrated != 1 {
		t.Fatalf("migrated = %d, want 1", migrated)
	}
	if _, ok := repo.backfilled["still"]; !ok {
		t.Error("still-legacy note was not backfilled")
	}
	if _, ok := repo.backfilled["changed"]; ok {
		t.Error("no-longer-legacy note was counted as backfilled")
	}
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./internal/application/note/ -run TestService_BackfillLegacyBlocks -v`

Expected: FAIL to compile with `svc.BackfillLegacyBlocks undefined`.

- [ ] **Step 3: Implement the service method**

In `backend/internal/application/note/service.go`, add `log` to the imports and add:

```go
// BackfillLegacyBlocks converts notes that predate the block editor. Each
// note is handled independently: a conversion or write failure is logged and
// skipped so one bad note cannot block the rest. A list failure is returned.
func (s *Service) BackfillLegacyBlocks(ctx context.Context) (int, error) {
	notes, err := s.repo.FindLegacyBlocks(ctx)
	if err != nil {
		return 0, err
	}
	migrated := 0
	for _, n := range notes {
		blocks, err := MarkdownToBlocks(n.Content)
		if err != nil {
			log.Printf("backfill blocks: convert note %s: %v", n.ID, err)
			continue
		}
		if err := s.repo.BackfillBlocks(ctx, n.ID, blocks); err != nil {
			if errors.Is(err, note.ErrNotLegacy) {
				continue
			}
			log.Printf("backfill blocks: store note %s: %v", n.ID, err)
			continue
		}
		migrated++
	}
	return migrated, nil
}
```

- [ ] **Step 4: Wire the backfill before serving**

In `backend/cmd/api/main.go`, immediately after `noteSvc := appnote.NewService(noteRepo)`, add:

```go
if migrated, err := noteSvc.BackfillLegacyBlocks(ctx); err != nil {
	log.Printf("warn: note blocks backfill: %v", err)
} else if migrated > 0 {
	log.Printf("backfilled blocks for %d legacy notes", migrated)
}
```

- [ ] **Step 5: Run the backend suite and vet**

Run: `cd backend && go test ./... && go vet ./...`

Expected: PASS with no vet output.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/application/note/service.go \
  backend/internal/application/note/service_test.go \
  backend/cmd/api/main.go
git commit -m "feat(notes): backfill legacy markdown on startup"
```

---

### Task 3: Close the roadmap item and refresh the in-app docs

**Files:**
- Modify: `docs/roadmap.md:10-25`
- Modify: `frontend/src/pages/Docs/content.tsx:222-227`
- Test: none (documentation), but run the frontend build.

**Interfaces:**
- Consumes: the behavior shipped in Tasks 1-2.
- Produces: no code interface; keeps the docs consistent with the new boot behavior.

- [ ] **Step 1: Update the roadmap**

In `docs/roadmap.md`:

1. Delete the `### Notes: migrate legacy Markdown to blocks` section from `## Pending`.
2. Add this entry at the top of `## Closed recently`:

```markdown
- **Legacy Markdown backfill** — notes with empty `blocks` are converted from
  `content` at startup; `content` and `updated_at` stay untouched. Shipped in
  `<hash>` (`git log -1 --format=%h` from the feature commit).
```

- [ ] **Step 2: Update the in-app note docs**

In `frontend/src/pages/Docs/content.tsx`, change the `blocks` row to:

```tsx
['blocks', 'string', 'TipTap JSON editor state; legacy Markdown is converted once at startup'],
```

Add this bullet at the top of the Notes capabilities list:

```tsx
'Legacy backfill: notes created before the block editor keep their Markdown in content and get blocks on the next server start; content stays as the export fallback.',
```

- [ ] **Step 3: Verify the frontend still builds**

Run: `cd frontend && pnpm run build`

Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add docs/roadmap.md frontend/src/pages/Docs/content.tsx
git commit -m "docs: close legacy markdown roadmap item"
```

---

## Startup Smoke Test (manual)

Run from the repo root after Task 2. Use a throwaway database so the real data
is untouched.

```bash
cd backend && go build -o /tmp/hube-api ./cmd/api && cd ..
TMP=$(mktemp -d)

# 1. First boot creates the schema.
DB_PATH="$TMP/hube.db" PORT=18090 HUBE_API_TOKEN=test /tmp/hube-api >"$TMP/first.log" 2>&1 &
PID=$!
for i in {1..50}; do curl -sf http://localhost:18090/health >/dev/null && break; sleep 0.1; done
kill -9 $PID; wait $PID 2>/dev/null

# 2. Seed one legacy note (blocks empty, content has Markdown).
python3 - "$TMP/hube.db" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute(
    "INSERT INTO notes (id,title,content,blocks,status,created_at,updated_at) "
    "VALUES (?,?,?,?,?,datetime('now'),datetime('now'))",
    ("legacy-1", "Legacy", "# Hello\n\nThis is **bold**.", "", "draft"),
)
db.commit()
PY

# 3. Second boot must report one migrated note and serve the converted blocks.
DB_PATH="$TMP/hube.db" PORT=18090 HUBE_API_TOKEN=test /tmp/hube-api >"$TMP/second.log" 2>&1 &
PID=$!
for i in {1..50}; do curl -sf http://localhost:18090/health >/dev/null && break; sleep 0.1; done
grep "backfilled blocks for 1 legacy notes" "$TMP/second.log"
curl -s -H "Authorization: Bearer test" http://localhost:18090/api/v1/notes/legacy-1
kill -9 $PID; wait $PID 2>/dev/null

# 4. Third boot must not migrate anything.
DB_PATH="$TMP/hube.db" PORT=18090 HUBE_API_TOKEN=test /tmp/hube-api >"$TMP/third.log" 2>&1 &
PID=$!
for i in {1..50}; do curl -sf http://localhost:18090/health >/dev/null && break; sleep 0.1; done
if grep -q "backfilled blocks" "$TMP/third.log"; then echo "unexpected second backfill"; else echo "idempotent"; fi
kill -9 $PID; wait $PID 2>/dev/null
```

Expected: step 3 prints the backfill log and JSON where `blocks` contains
`"type":"heading"` and `"type":"bold"`, while `content` is still
`# Hello\n\nThis is **bold**.`. Step 4 prints `idempotent`.

The API catches `SIGTERM` via `signal.NotifyContext` but does not shut the HTTP
server down, so the script uses `SIGKILL` for these throwaway processes.

## Verification Checklist

- [ ] `cd backend && go test ./...` passes.
- [ ] `cd backend && go vet ./...` reports nothing.
- [ ] `cd frontend && pnpm run build` passes.
- [ ] The Startup Smoke Test prints the backfill log, serves the converted
      blocks with the original `content`, and reports `idempotent`.
- [ ] The live "Welcome to Notes" note renders with a heading, bold text, a
      list, and a code block.
