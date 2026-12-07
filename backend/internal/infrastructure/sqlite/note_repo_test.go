package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	appnote "github.com/husari/hube/internal/application/note"
	"github.com/husari/hube/internal/domain/note"
)

func TestBlocksToText(t *testing.T) {
	tests := []struct {
		name    string
		blocks  string
		want    string
		wantErr bool
	}{
		{
			name:   "empty string",
			blocks: "",
			want:   "",
		},
		{
			name:    "invalid JSON",
			blocks:  "not json",
			want:    "",
			wantErr: true,
		},
		{
			name:   "single paragraph",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hello world"}]}]}`,
			want:   "Hello world",
		},
		{
			name:   "multiple paragraphs",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hello world"}]},{"type":"paragraph","content":[{"type":"text","text":"Goodbye world"}]}]}`,
			want:   "Hello world Goodbye world",
		},
		{
			name:   "heading and paragraph",
			blocks: `{"type":"doc","content":[{"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"Title"}]},{"type":"paragraph","content":[{"type":"text","text":"Hello world"}]}]}`,
			want:   "Title Hello world",
		},
		{
			name:   "nested list items",
			blocks: `{"type":"doc","content":[{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Item 1"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Item 2"}]}]}]}]}`,
			want:   "Item 1 Item 2",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := blocksToText(tt.blocks)
			if (err != nil) != tt.wantErr {
				t.Fatalf("blocksToText() error = %v, wantErr %v", err, tt.wantErr)
			}
			if got != tt.want {
				t.Errorf("blocksToText() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestExtractLinks(t *testing.T) {
	tests := []struct {
		name   string
		blocks string
		want   []string
	}{
		{
			name:   "empty string",
			blocks: "",
			want:   nil,
		},
		{
			name:   "no links",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hello world"}]}]}`,
			want:   nil,
		},
		{
			name:   "single link",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[Other Note]] for details"}]}]}`,
			want:   []string{"Other Note"},
		},
		{
			name:   "multiple links",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[Note A]] and [[Note B]]"}]}]}`,
			want:   []string{"Note A", "Note B"},
		},
		{
			name:   "duplicate links deduplicated",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"[[Note A]] again [[Note A]]"}]}]}`,
			want:   []string{"Note A"},
		},
		{
			name:   "html-escaped ampersand",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[R\u0026D]] for details"}]}]}`,
			want:   []string{"R&D"},
		},
		{
			name:   "html-escaped angle bracket",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[A \u003c B]]"}]}]}`,
			want:   []string{"A < B"},
		},
		{
			name:   "escaped quotes",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[Bob's \"Note\"]]"}]}]}`,
			want:   []string{`Bob's "Note"`},
		},
		{
			name:   "escaped backslash",
			blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[C:\\path]]"}]}]}`,
			want:   []string{`C:\path`},
		},
		{
			name:   "ignores attributes",
			blocks: `{"type":"doc","content":[{"type":"paragraph","attrs":{"data":"[[Not A Link]]"},"content":[{"type":"text","text":"plain"}]}]}`,
			want:   nil,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := extractLinks(tt.blocks)
			if len(got) != len(tt.want) {
				t.Fatalf("extractLinks() = %v, want %v", got, tt.want)
			}
			for i := range got {
				if got[i] != tt.want[i] {
					t.Errorf("extractLinks()[%d] = %q, want %q", i, got[i], tt.want[i])
				}
			}
		})
	}
}

func TestLinkSnippet(t *testing.T) {
	tests := []struct {
		name    string
		content string
		title   string
		want    string
	}{
		{
			name:    "short content with mention is returned whole",
			content: "See [[Alpha]] now",
			title:   "Alpha",
			want:    "See [[Alpha]] now",
		},
		{
			name:    "empty content",
			content: "",
			title:   "Alpha",
			want:    "",
		},
		{
			name:    "mention at start with long tail",
			content: "[[Alpha]] " + strings.Repeat("a", 100),
			title:   "Alpha",
			// The 80-rune window starts after the link, so the space counts.
			want: "[[Alpha]] " + strings.Repeat("a", 79) + "…",
		},
		{
			name:    "mention at end with long head",
			content: strings.Repeat("b", 100) + "[[Alpha]]",
			title:   "Alpha",
			want:    "…" + strings.Repeat("b", 80) + "[[Alpha]]",
		},
		{
			name:    "multi-byte runes are not split",
			content: strings.Repeat("é", 100) + "[[Nota]]" + strings.Repeat("ü", 100),
			title:   "Nota",
			want:    "…" + strings.Repeat("é", 80) + "[[Nota]]" + strings.Repeat("ü", 80) + "…",
		},
		{
			name:    "case-insensitive match keeps original casing",
			content: "Before [[ALPHA]] after",
			title:   "alpha",
			want:    "Before [[ALPHA]] after",
		},
		{
			name:    "renamed target falls back to head",
			content: "The new title is nowhere in this text.",
			title:   "Old Title",
			want:    "The new title is nowhere in this text.",
		},
		{
			name:    "fallback head is bounded",
			content: strings.Repeat("c", 100),
			title:   "Old Title",
			want:    strings.Repeat("c", 80) + "…",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := linkSnippet(tt.content, tt.title); got != tt.want {
				t.Errorf("linkSnippet() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestNoteRepo_LinksStoredOnCreateAndUpdate(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	target := &note.Note{Title: "Other Note", Status: note.StatusDraft}
	if err := repo.Create(ctx, target); err != nil {
		t.Fatalf("create target note: %v", err)
	}

	source := &note.Note{
		Title:  "Source Note",
		Blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"See [[Other Note]]"}]}]}`,
		Status: note.StatusDraft,
	}
	if err := repo.Create(ctx, source); err != nil {
		t.Fatalf("create source note: %v", err)
	}

	links, err := repo.FindAllLinks(ctx)
	if err != nil {
		t.Fatalf("find all links: %v", err)
	}
	if len(links) != 1 {
		t.Fatalf("expected 1 link, got %d: %+v", len(links), links)
	}
	if links[0].NoteID != source.ID || links[0].TargetNoteID != target.ID {
		t.Errorf("link = %+v, want note_id=%s target_note_id=%s", links[0], source.ID, target.ID)
	}

	// Update source note to remove the link — old link rows must be replaced.
	source.Blocks = `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"No links here"}]}]}`
	if err := repo.Update(ctx, source); err != nil {
		t.Fatalf("update source note: %v", err)
	}

	links, err = repo.FindAllLinks(ctx)
	if err != nil {
		t.Fatalf("find all links after update: %v", err)
	}
	if len(links) != 0 {
		t.Fatalf("expected 0 links after removing link text, got %d: %+v", len(links), links)
	}
}

func TestNoteRepo_LinksIgnoreUnknownAndSelfTitles(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	source := &note.Note{
		Title:  "Self Ref",
		Blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"[[Self Ref]] and [[Nonexistent]]"}]}]}`,
		Status: note.StatusDraft,
	}
	if err := repo.Create(ctx, source); err != nil {
		t.Fatalf("create source note: %v", err)
	}

	links, err := repo.FindAllLinks(ctx)
	if err != nil {
		t.Fatalf("find all links: %v", err)
	}
	if len(links) != 0 {
		t.Fatalf("expected 0 links (self-link and unknown title ignored), got %d: %+v", len(links), links)
	}
}

func TestNoteRepo_Create_MalformedBlocksReturnsValidationError(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	n := &note.Note{
		Title:  "Bad Blocks",
		Blocks: "not json",
		Status: note.StatusDraft,
	}

	err = repo.Create(ctx, n)
	if err == nil {
		t.Fatal("expected an error for malformed blocks, got nil")
	}
	var valErr *note.ValidationError
	if !errors.As(err, &valErr) {
		t.Fatalf("expected error to be (or wrap) a *note.ValidationError so the HTTP handler returns 400, got: %T: %v", err, err)
	}
}

func assertProperties(t *testing.T, got []note.Property, want []note.Property) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("property count = %d, want %d: %+v", len(got), len(want), got)
	}
	for i := range want {
		if got[i].Key != want[i].Key || got[i].Type != want[i].Type {
			t.Fatalf("property[%d] = {%s,%s}, want {%s,%s}", i, got[i].Key, got[i].Type, want[i].Key, want[i].Type)
		}
		if !reflect.DeepEqual(got[i].Value, want[i].Value) {
			t.Fatalf("property %q value = %#v, want %#v", want[i].Key, got[i].Value, want[i].Value)
		}
	}
}

func TestNoteRepo_Properties(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	n := &note.Note{Title: "Property Note", Status: note.StatusDraft}
	if err := repo.Create(ctx, n); err != nil {
		t.Fatalf("create note: %v", err)
	}

	props := []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
		{Key: "published", Type: note.PropertyDate, Value: "2024-03-11"},
		{Key: "rating", Type: note.PropertyNumber, Value: float64(8)},
		{Key: "source", Type: note.PropertyText, Value: "https://example.com"},
		{Key: "topics", Type: note.PropertyList, Value: []string{"design", "tools"}},
	}
	if err := repo.SetProperties(ctx, n.ID, props); err != nil {
		t.Fatalf("set properties: %v", err)
	}

	want := []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
		{Key: "published", Type: note.PropertyDate, Value: "2024-03-11"},
		{Key: "rating", Type: note.PropertyNumber, Value: float64(8)},
		{Key: "source", Type: note.PropertyText, Value: "https://example.com"},
		{Key: "topics", Type: note.PropertyList, Value: []any{"design", "tools"}},
	}

	got, err := repo.FindByID(ctx, n.ID)
	if err != nil {
		t.Fatalf("find note: %v", err)
	}
	assertProperties(t, got.Properties, want)

	// Replace the whole set.
	if err := repo.SetProperties(ctx, n.ID, []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
	}); err != nil {
		t.Fatalf("replace properties: %v", err)
	}
	got, err = repo.FindByID(ctx, n.ID)
	if err != nil {
		t.Fatalf("find note after replace: %v", err)
	}
	assertProperties(t, got.Properties, []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
	})

	// A failed replace must leave the previous set intact.
	if err := repo.SetProperties(ctx, n.ID, []note.Property{
		{Key: "dup", Type: note.PropertyText, Value: "one"},
		{Key: "dup", Type: note.PropertyText, Value: "two"},
	}); err == nil {
		t.Fatal("expected duplicate key insert to fail")
	}
	got, err = repo.FindByID(ctx, n.ID)
	if err != nil {
		t.Fatalf("find note after failed replace: %v", err)
	}
	assertProperties(t, got.Properties, []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
	})

	// Clearing works.
	if err := repo.SetProperties(ctx, n.ID, nil); err != nil {
		t.Fatalf("clear properties: %v", err)
	}
	got, err = repo.FindByID(ctx, n.ID)
	if err != nil {
		t.Fatalf("find note after clear: %v", err)
	}
	assertProperties(t, got.Properties, nil)

	// Cascade on note delete.
	if err := repo.SetProperties(ctx, n.ID, props); err != nil {
		t.Fatalf("set before delete: %v", err)
	}
	if err := repo.Delete(ctx, n.ID); err != nil {
		t.Fatalf("delete note: %v", err)
	}
	var count int
	if err := db.Get(&count, `SELECT COUNT(*) FROM note_properties WHERE note_id = ?`, n.ID); err != nil {
		t.Fatalf("count after delete: %v", err)
	}
	if count != 0 {
		t.Fatalf("expected cascade delete, got %d rows", count)
	}
}

func TestNoteRepo_Properties_TouchesNote(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	n := &note.Note{Title: "Touch Note", Status: note.StatusDraft}
	if err := repo.Create(ctx, n); err != nil {
		t.Fatalf("create note: %v", err)
	}

	if _, err := db.ExecContext(ctx,
		`UPDATE notes SET updated_at = '2000-01-01 00:00:00' WHERE id = ?`, n.ID); err != nil {
		t.Fatalf("force old updated_at: %v", err)
	}

	if err := repo.SetProperties(ctx, n.ID, []note.Property{
		{Key: "rating", Type: note.PropertyNumber, Value: float64(1)},
	}); err != nil {
		t.Fatalf("set properties: %v", err)
	}

	got, err := repo.FindByID(ctx, n.ID)
	if err != nil {
		t.Fatalf("find note: %v", err)
	}
	if !got.UpdatedAt.After(time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("UpdatedAt = %v, want after 2000-01-01T00:00:00Z", got.UpdatedAt)
	}
}

func TestNoteRepo_Properties_MissingNote(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	err = repo.SetProperties(ctx, "missing", nil)
	if err == nil {
		t.Fatal("expected an error for a missing note")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected error to wrap sql.ErrNoRows, got: %v", err)
	}
}

func TestNoteRepo_Properties_ListAndSearch(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	empty, err := repo.FindAll(ctx, nil)
	if err != nil {
		t.Fatalf("find all on empty db: %v", err)
	}
	if empty == nil {
		t.Fatal("find all on empty db returned nil, want non-nil empty slice")
	}
	if len(empty) != 0 {
		t.Fatalf("find all on empty db returned %d notes: %+v", len(empty), empty)
	}

	makeNote := func(title string) *note.Note {
		n := &note.Note{Title: title, Status: note.StatusDraft}
		if err := repo.Create(ctx, n); err != nil {
			t.Fatalf("create %s: %v", title, err)
		}
		return n
	}

	alpha := makeNote("Alpha")
	beta := makeNote("Beta")
	makeNote("Gamma")

	alphaProps := []note.Property{
		{Key: "rating", Type: note.PropertyNumber, Value: float64(8)},
		{Key: "source", Type: note.PropertyText, Value: "https://example.com"},
	}
	if err := repo.SetProperties(ctx, alpha.ID, alphaProps); err != nil {
		t.Fatalf("set alpha properties: %v", err)
	}
	if err := repo.SetProperties(ctx, beta.ID, []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
	}); err != nil {
		t.Fatalf("set beta properties: %v", err)
	}

	all, err := repo.FindAll(ctx, nil)
	if err != nil {
		t.Fatalf("find all: %v", err)
	}
	byTitle := make(map[string]note.Note, len(all))
	for _, n := range all {
		byTitle[n.Title] = n
	}

	gotAlpha, ok := byTitle["Alpha"]
	if !ok {
		t.Fatalf("alpha missing from FindAll: %+v", all)
	}
	assertProperties(t, gotAlpha.Properties, []note.Property{
		{Key: "rating", Type: note.PropertyNumber, Value: float64(8)},
		{Key: "source", Type: note.PropertyText, Value: "https://example.com"},
	})

	gotBeta, ok := byTitle["Beta"]
	if !ok {
		t.Fatalf("beta missing from FindAll: %+v", all)
	}
	assertProperties(t, gotBeta.Properties, []note.Property{
		{Key: "archived", Type: note.PropertyBoolean, Value: true},
	})

	gotGamma, ok := byTitle["Gamma"]
	if !ok {
		t.Fatalf("gamma missing from FindAll: %+v", all)
	}
	if gotGamma.Properties == nil {
		t.Fatal("gamma properties is nil, want non-nil empty slice")
	}
	if len(gotGamma.Properties) != 0 {
		t.Fatalf("gamma properties = %+v, want empty", gotGamma.Properties)
	}

	found, err := repo.Search(ctx, "Alpha")
	if err != nil {
		t.Fatalf("search alpha: %v", err)
	}
	if len(found) != 1 || found[0].Title != "Alpha" {
		t.Fatalf("search alpha = %+v, want one Alpha note", found)
	}
	assertProperties(t, found[0].Properties, []note.Property{
		{Key: "rating", Type: note.PropertyNumber, Value: float64(8)},
		{Key: "source", Type: note.PropertyText, Value: "https://example.com"},
	})

	found, err = repo.Search(ctx, "Gamma")
	if err != nil {
		t.Fatalf("search gamma: %v", err)
	}
	if len(found) != 1 || found[0].Title != "Gamma" {
		t.Fatalf("search gamma = %+v, want one Gamma note", found)
	}
	if found[0].Properties == nil {
		t.Fatal("search gamma properties is nil, want non-nil empty slice")
	}
	if len(found[0].Properties) != 0 {
		t.Fatalf("search gamma properties = %+v, want empty", found[0].Properties)
	}
}

func TestNoteRepo_Properties_BatchChunks(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	const noteCount = 501
	wantIdx := make(map[string]int, noteCount)
	for i := 0; i < noteCount; i++ {
		title := fmt.Sprintf("Chunk %03d", i)
		n := &note.Note{Title: title, Status: note.StatusDraft}
		if err := repo.Create(ctx, n); err != nil {
			t.Fatalf("create %s: %v", title, err)
		}
		if err := repo.SetProperties(ctx, n.ID, []note.Property{
			{Key: "idx", Type: note.PropertyNumber, Value: float64(i)},
		}); err != nil {
			t.Fatalf("set properties for %s: %v", title, err)
		}
		wantIdx[title] = i
	}

	notes, err := repo.FindAll(ctx, nil)
	if err != nil {
		t.Fatalf("find all: %v", err)
	}
	if len(notes) != noteCount {
		t.Fatalf("find all returned %d notes, want %d", len(notes), noteCount)
	}

	seen := make(map[string]bool, noteCount)
	for _, n := range notes {
		want, ok := wantIdx[n.Title]
		if !ok {
			t.Fatalf("unexpected note title %q", n.Title)
		}
		seen[n.Title] = true
		if len(n.Properties) != 1 || n.Properties[0].Key != "idx" {
			t.Fatalf("note %q properties = %+v, want single idx property", n.Title, n.Properties)
		}
		if n.Properties[0].Type != note.PropertyNumber {
			t.Fatalf("note %q idx type = %q, want %q", n.Title, n.Properties[0].Type, note.PropertyNumber)
		}
		got, ok := n.Properties[0].Value.(float64)
		if !ok {
			t.Fatalf("note %q idx value = %#v, want float64", n.Title, n.Properties[0].Value)
		}
		if got != float64(want) {
			t.Fatalf("note %q idx = %v, want %d (cross-note leakage)", n.Title, got, want)
		}
	}
	if len(seen) != noteCount {
		t.Fatalf("find all returned %d distinct notes, want %d", len(seen), noteCount)
	}
}

func TestNoteRepo_FindNoteIDByProperty(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	alpha := &note.Note{Title: "Alpha", Status: note.StatusDraft}
	if err := repo.Create(ctx, alpha); err != nil {
		t.Fatalf("create alpha: %v", err)
	}
	beta := &note.Note{Title: "Beta", Status: note.StatusDraft}
	if err := repo.Create(ctx, beta); err != nil {
		t.Fatalf("create beta: %v", err)
	}

	if err := repo.SetProperties(ctx, alpha.ID, []note.Property{
		{Key: "source", Type: note.PropertyText, Value: "https://example.com/alpha"},
	}); err != nil {
		t.Fatalf("set alpha properties: %v", err)
	}
	if err := repo.SetProperties(ctx, beta.ID, []note.Property{
		{Key: "source", Type: note.PropertyText, Value: "https://example.com/beta"},
		{Key: "rating", Type: note.PropertyNumber, Value: float64(8)},
	}); err != nil {
		t.Fatalf("set beta properties: %v", err)
	}

	// Exact key plus JSON-encoded value returns the note holding it.
	got, err := repo.FindNoteIDByProperty(ctx, "source", `"https://example.com/alpha"`)
	if err != nil {
		t.Fatalf("find by alpha source: %v", err)
	}
	if got != alpha.ID {
		t.Fatalf("find by alpha source = %q, want alpha id %q", got, alpha.ID)
	}

	got, err = repo.FindNoteIDByProperty(ctx, "source", `"https://example.com/beta"`)
	if err != nil {
		t.Fatalf("find by beta source: %v", err)
	}
	if got != beta.ID {
		t.Fatalf("find by beta source = %q, want beta id %q", got, beta.ID)
	}

	// Non-text values are stored as their JSON form too.
	got, err = repo.FindNoteIDByProperty(ctx, "rating", "8")
	if err != nil {
		t.Fatalf("find by rating: %v", err)
	}
	if got != beta.ID {
		t.Fatalf("find by rating = %q, want beta id %q", got, beta.ID)
	}

	// The same value stored under a different key misses.
	got, err = repo.FindNoteIDByProperty(ctx, "rating", `"https://example.com/alpha"`)
	if err != nil {
		t.Fatalf("find by wrong key: %v", err)
	}
	if got != "" {
		t.Fatalf("find by wrong key = %q, want empty", got)
	}

	// The stored form of a text value is the JSON string: the raw,
	// unencoded text must not match.
	got, err = repo.FindNoteIDByProperty(ctx, "source", "https://example.com/alpha")
	if err != nil {
		t.Fatalf("find by raw value: %v", err)
	}
	if got != "" {
		t.Fatalf("find by raw value = %q, want empty (stored form is JSON-encoded)", got)
	}

	// A missing key misses without error.
	got, err = repo.FindNoteIDByProperty(ctx, "missing", `"https://example.com/alpha"`)
	if err != nil {
		t.Fatalf("find by missing key: %v", err)
	}
	if got != "" {
		t.Fatalf("find by missing key = %q, want empty", got)
	}

	// A missing value under an existing key misses without error.
	got, err = repo.FindNoteIDByProperty(ctx, "source", `"https://example.com/nowhere"`)
	if err != nil {
		t.Fatalf("find by missing value: %v", err)
	}
	if got != "" {
		t.Fatalf("find by missing value = %q, want empty", got)
	}
}

// FindNoteIDByProperty must stay deterministic when two notes hold the
// exact same (key, value): "first" means the lexicographically smallest
// note id — stable by id, not whichever matching row a scan happens to
// visit first.
func TestNoteRepo_FindNoteIDByProperty_TieBreak(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	// Like a page clipped twice: two notes can carry the same source URL.
	const url = "https://example.com/clipped-twice"
	one := &note.Note{Title: "Clipped Once", Status: note.StatusDraft}
	if err := repo.Create(ctx, one); err != nil {
		t.Fatalf("create first note: %v", err)
	}
	two := &note.Note{Title: "Clipped Again", Status: note.StatusDraft}
	if err := repo.Create(ctx, two); err != nil {
		t.Fatalf("create second note: %v", err)
	}

	// Both notes hold source = url. Store the larger id's row first:
	// without the ORDER BY, SQLite returns matching rows in insertion
	// order, so the expected id only wins through the id ordering, not
	// through storage luck.
	want := min(one.ID, two.ID)
	for _, id := range []string{max(one.ID, two.ID), want} {
		if err := repo.SetProperties(ctx, id, []note.Property{
			{Key: "source", Type: note.PropertyText, Value: url},
		}); err != nil {
			t.Fatalf("set source on %s: %v", id, err)
		}
	}

	// The value is the JSON-encoded stored form of the text.
	got, err := repo.FindNoteIDByProperty(ctx, "source", strconv.Quote(url))
	if err != nil {
		t.Fatalf("find by shared source: %v", err)
	}
	if got != want {
		t.Fatalf("find by shared source = %q, want lexicographically smaller id %q", got, want)
	}
}

func TestNoteRepo_Update_MalformedBlocksReturnsValidationError(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	n := &note.Note{Title: "Ok Note", Status: note.StatusDraft}
	if err := repo.Create(ctx, n); err != nil {
		t.Fatalf("create note: %v", err)
	}

	n.Blocks = "not json"
	err = repo.Update(ctx, n)
	if err == nil {
		t.Fatal("expected an error for malformed blocks, got nil")
	}
	var valErr *note.ValidationError
	if !errors.As(err, &valErr) {
		t.Fatalf("expected error to be (or wrap) a *note.ValidationError so the HTTP handler returns 400, got: %T: %v", err, err)
	}
}

// blocksWithText builds the minimal ProseMirror document holding text, the
// same shape the editor persists.
func blocksWithText(text string) string {
	return `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":` + strconv.Quote(text) + `}]}]}`
}

func mustCreateNote(t *testing.T, repo *NoteRepo, n *note.Note) {
	t.Helper()
	if err := repo.Create(context.Background(), n); err != nil {
		t.Fatalf("create note %q: %v", n.Title, err)
	}
}

func TestNoteRepo_FindBacklinks(t *testing.T) {
	tests := []struct {
		name string
		seed func(t *testing.T, repo *NoteRepo) (targetID string, want []note.Backlink)
	}{
		{
			name: "resolved link",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				target := &note.Note{Title: "Target Note", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				source := &note.Note{
					Title:  "Source Note",
					Blocks: blocksWithText("See [[Target Note]] for details"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Source Note",
					Snippet:  "See [[Target Note]] for details",
					Resolved: true,
				}}
			},
		},
		{
			name: "mention written before the target existed",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				source := &note.Note{
					Title:  "Early Bird",
					Blocks: blocksWithText("Notes on [[Later Target]] here"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: "Later Target", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Early Bird",
					Snippet:  "Notes on [[Later Target]] here",
					Resolved: false,
				}}
			},
		},
		{
			name: "resolved row and mention dedupe to one resolved entry",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				source := &note.Note{
					Title:  "Both Sources",
					Blocks: blocksWithText("See [[Dedupe Target]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: "Dedupe Target", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				// Updating after the target exists stores the note_links row,
				// so the note now appears in both queries.
				if err := repo.Update(context.Background(), source); err != nil {
					t.Fatalf("update source note: %v", err)
				}
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Both Sources",
					Snippet:  "See [[Dedupe Target]]",
					Resolved: true,
				}}
			},
		},
		{
			name: "self references excluded",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				other := &note.Note{
					Title:  "Other Note",
					Blocks: blocksWithText("Pointing at [[Self Note]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, other)
				target := &note.Note{
					Title:  "Self Note",
					Blocks: blocksWithText("Linking [[Self Note]] itself"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   other.ID,
					Title:    "Other Note",
					Snippet:  "Pointing at [[Self Note]]",
					Resolved: false,
				}}
			},
		},
		{
			name: "wildcard characters in the title match literally",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				// A pattern-based match would treat % and _ as wildcards and
				// match the decoys: [[AxB]] when both are live, [[A%xB]] when
				// the literal % survives but _ is still a wildcard.
				for _, text := range []string{"See [[AxB]] here", "See [[A%xB]] here"} {
					decoy := &note.Note{
						Title:  "Decoy " + text,
						Blocks: blocksWithText(text),
						Status: note.StatusDraft,
					}
					mustCreateNote(t, repo, decoy)
				}
				source := &note.Note{
					Title:  "Wildcard Source",
					Blocks: blocksWithText("See [[A%_B]] here"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: "A%_B", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Wildcard Source",
					Snippet:  "See [[A%_B]] here",
					Resolved: false,
				}}
			},
		},
		{
			name: "backslash in the title matches literally",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				// Backslash is an escape character in LIKE and in regexps.
				decoy := &note.Note{
					Title:  "Decoy",
					Blocks: blocksWithText("see [[C:notes]] here"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, decoy)
				source := &note.Note{
					Title:  "Path Source",
					Blocks: blocksWithText(`see [[C:\notes]] here`),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: `C:\notes`, Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Path Source",
					Snippet:  `see [[C:\notes]] here`,
					Resolved: false,
				}}
			},
		},
		{
			name: "mention match is case-insensitive",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				source := &note.Note{
					Title:  "Lowercase Mention",
					Blocks: blocksWithText("see [[target title]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: "Target Title", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Lowercase Mention",
					Snippet:  "see [[target title]]",
					Resolved: false,
				}}
			},
		},
		{
			name: "mention match folds non-ASCII case",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				source := &note.Note{
					Title:  "French Mention",
					Blocks: blocksWithText("notes de l'[[école]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: "École", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "French Mention",
					Snippet:  "notes de l'[[école]]",
					Resolved: false,
				}}
			},
		},
		{
			name: "mention match folds uppercase non-ASCII source",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				source := &note.Note{
					Title:  "Shouting French Mention",
					Blocks: blocksWithText("notes de l'[[ÉCOLE]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, source)
				target := &note.Note{Title: "École", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{{
					NoteID:   source.ID,
					Title:    "Shouting French Mention",
					Snippet:  "notes de l'[[ÉCOLE]]",
					Resolved: false,
				}}
			},
		},
		{
			name: "resolved entries come first, each group ordered by title",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				// Mentions are created in reverse title order so that dropping
				// the SQL ORDER BY changes the result.
				yankee := &note.Note{
					Title:  "Yankee Mention",
					Blocks: blocksWithText("[[Order Target]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, yankee)
				beta := &note.Note{
					Title:  "Beta Mention",
					Blocks: blocksWithText("[[Order Target]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, beta)
				target := &note.Note{Title: "Order Target", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				zulu := &note.Note{
					Title:  "Zulu Link",
					Blocks: blocksWithText("[[Order Target]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, zulu)
				alpha := &note.Note{
					Title:  "Alpha Link",
					Blocks: blocksWithText("[[Order Target]]"),
					Status: note.StatusDraft,
				}
				mustCreateNote(t, repo, alpha)
				return target.ID, []note.Backlink{
					{NoteID: alpha.ID, Title: "Alpha Link", Snippet: "[[Order Target]]", Resolved: true},
					{NoteID: zulu.ID, Title: "Zulu Link", Snippet: "[[Order Target]]", Resolved: true},
					{NoteID: beta.ID, Title: "Beta Mention", Snippet: "[[Order Target]]", Resolved: false},
					{NoteID: yankee.ID, Title: "Yankee Mention", Snippet: "[[Order Target]]", Resolved: false},
				}
			},
		},
		{
			name: "note without backlinks",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				target := &note.Note{Title: "Lonely Note", Status: note.StatusDraft}
				mustCreateNote(t, repo, target)
				return target.ID, []note.Backlink{}
			},
		},
		{
			name: "missing note",
			seed: func(t *testing.T, repo *NoteRepo) (string, []note.Backlink) {
				t.Helper()
				return "missing-note-id", nil
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			db, err := Open(":memory:")
			if err != nil {
				t.Fatalf("open db: %v", err)
			}
			defer db.Close()

			repo := NewNoteRepo(db)
			targetID, want := tt.seed(t, repo)

			got, err := repo.FindBacklinks(context.Background(), targetID)
			if err != nil {
				t.Fatalf("find backlinks: %v", err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("FindBacklinks() = %+v, want %+v", got, want)
			}
		})
	}
}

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

func TestNoteRepo_FindLegacyBlocks_WhitespaceVariants(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()
	now := time.Now()

	cases := []struct {
		name    string
		blocks  string
		content string
		want    bool
	}{
		{name: "tab blocks", blocks: "\t", content: "text", want: true},
		{name: "newline blocks", blocks: "\n", content: "text", want: true},
		{name: "crlf blocks", blocks: "\r\n", content: "text", want: true},
		{name: "nbsp blocks", blocks: "\u00a0", content: "text", want: true},
		{name: "tab content", blocks: "", content: "\t", want: false},
		{name: "newline content", blocks: "", content: "\n", want: false},
		{name: "nbsp content", blocks: "", content: "\u00a0", want: false},
		{name: "plain blocks", blocks: "plain", content: "text", want: false},
	}

	wantIDs := map[string]bool{}
	for i, tc := range cases {
		id := fmt.Sprintf("ws-%d", i)
		if tc.want {
			wantIDs[id] = true
		}
		if _, err := db.ExecContext(ctx,
			`INSERT INTO notes (id,title,content,blocks,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
			id, tc.name, tc.content, tc.blocks, note.StatusDraft, now, now,
		); err != nil {
			t.Fatalf("insert %s: %v", tc.name, err)
		}
	}

	got, err := repo.FindLegacyBlocks(ctx)
	if err != nil {
		t.Fatalf("find legacy blocks: %v", err)
	}
	gotIDs := map[string]bool{}
	for _, n := range got {
		gotIDs[n.ID] = true
	}
	if len(gotIDs) != len(wantIDs) {
		t.Fatalf("legacy ids = %+v, want %+v", gotIDs, wantIDs)
	}
	for id := range wantIDs {
		if !gotIDs[id] {
			t.Errorf("missing legacy id %s (got %+v)", id, gotIDs)
		}
	}
}

func TestNoteRepo_BackfillLegacyBlocks_EndToEnd(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	for _, title := range []string{"R&D", "Target Note"} {
		if err := repo.Create(ctx, &note.Note{Title: title, Status: note.StatusDraft}); err != nil {
			t.Fatalf("create target %q: %v", title, err)
		}
	}

	content := "# Welcome to hube Notes\n\nSee [[R&D]] and [[Target Note]].\n\nThis is **bold**."
	legacy := &note.Note{Title: "Legacy", Content: content, Status: note.StatusDraft}
	if err := repo.Create(ctx, legacy); err != nil {
		t.Fatalf("create legacy: %v", err)
	}
	before, err := repo.FindByID(ctx, legacy.ID)
	if err != nil || before == nil {
		t.Fatalf("find legacy before: %v", err)
	}

	svc := appnote.NewService(repo)
	migrated, err := svc.BackfillLegacyBlocks(ctx)
	if err != nil {
		t.Fatalf("backfill: %v", err)
	}
	if migrated != 1 {
		t.Fatalf("migrated = %d, want 1", migrated)
	}

	after, err := repo.FindByID(ctx, legacy.ID)
	if err != nil || after == nil {
		t.Fatalf("find legacy after: %v", err)
	}
	for _, want := range []string{`"type":"heading"`, `"type":"bold"`} {
		if !strings.Contains(after.Blocks, want) {
			t.Errorf("blocks missing %s: %s", want, after.Blocks)
		}
	}
	if after.Content != before.Content {
		t.Errorf("content changed: got %q, want %q", after.Content, before.Content)
	}
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Errorf("updated_at changed: got %v, want %v", after.UpdatedAt, before.UpdatedAt)
	}

	for _, title := range []string{"R&D", "Target Note"} {
		var targetID string
		if err := db.GetContext(ctx, &targetID, `SELECT id FROM notes WHERE title = ?`, title); err != nil {
			t.Fatalf("find target %q: %v", title, err)
		}
		backlinks, err := repo.FindBacklinks(ctx, targetID)
		if err != nil {
			t.Fatalf("find backlinks for %q: %v", title, err)
		}
		if len(backlinks) != 1 || !backlinks[0].Resolved {
			t.Errorf("backlinks for %q = %+v, want one resolved", title, backlinks)
		}
	}

	again, err := svc.BackfillLegacyBlocks(ctx)
	if err != nil {
		t.Fatalf("second backfill: %v", err)
	}
	if again != 0 {
		t.Fatalf("second backfill migrated %d, want 0", again)
	}
}

func TestNoteRepo_BackfillBlocks_DoesNotOverwriteNewerBlocks(t *testing.T) {
	db, err := Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()

	repo := NewNoteRepo(db)
	ctx := context.Background()

	n := &note.Note{Title: "Legacy", Content: "raw", Status: note.StatusDraft}
	if err := repo.Create(ctx, n); err != nil {
		t.Fatalf("create legacy: %v", err)
	}

	saved := `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"user edit"}]}]}`
	n.Blocks = saved
	if err := repo.Update(ctx, n); err != nil {
		t.Fatalf("concurrent save: %v", err)
	}

	converted := `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"backfill"}]}]}`
	err = repo.BackfillBlocks(ctx, n.ID, converted)
	if !errors.Is(err, note.ErrNotLegacy) {
		t.Fatalf("BackfillBlocks() error = %v, want ErrNotLegacy", err)
	}

	after, err := repo.FindByID(ctx, n.ID)
	if err != nil || after == nil {
		t.Fatalf("find after: %v", err)
	}
	if after.Blocks != saved {
		t.Errorf("blocks overwritten: got %q, want %q", after.Blocks, saved)
	}
}
