package note

import (
	"context"
	"errors"
)

// ErrNotLegacy is returned by BackfillBlocks when the note no longer has empty
// blocks, for example because a concurrent save already wrote valid blocks.
var ErrNotLegacy = errors.New("note is no longer legacy")

type Repository interface {
	FindAll(ctx context.Context, folderID *string) ([]Note, error)
	FindByID(ctx context.Context, id string) (*Note, error)
	Search(ctx context.Context, query string) ([]Note, error)
	Create(ctx context.Context, n *Note) error
	Update(ctx context.Context, n *Note) error
	Delete(ctx context.Context, id string) error
	SetTags(ctx context.Context, noteID string, tags []string) error
	SetProperties(ctx context.Context, noteID string, props []Property) error
	// FindLegacyBlocks returns notes whose blocks are empty after trimming and
	// whose content has visible text. The backfill converts these once at boot.
	FindLegacyBlocks(ctx context.Context) ([]Note, error)
	// BackfillBlocks stores converted blocks for a legacy note, refreshes its
	// wikilinks, and leaves content and updated_at untouched.
	BackfillBlocks(ctx context.Context, noteID, blocks string) error
	// FindNoteIDByProperty returns the id of the first note holding the exact
	// property value, or "" when none does. value is the JSON-encoded stored form.
	FindNoteIDByProperty(ctx context.Context, key, value string) (string, error)
	FindAllLinks(ctx context.Context) ([]Link, error)
	// FindBacklinks returns the notes that reference the given note: rows in
	// note_links targeting it (resolved: true), plus notes whose content mentions
	// "[[<title>]]" but have no note_links row (resolved: false). Deduped by
	// note id with resolved winning; self-references excluded. A missing note
	// returns (nil, nil).
	FindBacklinks(ctx context.Context, noteID string) ([]Backlink, error)
	Graph(ctx context.Context) (*Graph, error)
}

// Link represents a `[[Title]]` reference from one note's blocks to another
// note, resolved to note IDs.
type Link struct {
	NoteID       string `json:"note_id" db:"note_id"`
	TargetNoteID string `json:"target_note_id" db:"target_note_id"`
}

// GraphNode is a single vertex in the notes graph: a note, a task, or a
// project. IDs are namespaced by type (e.g. "note:<id>") so they stay unique
// across entity kinds.
type GraphNode struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Type  string `json:"type"`
}

// GraphEdge connects two graph nodes. Type describes the relationship:
// "link" for a [[Title]] note-to-note reference, "task" for a task linked to
// a note, "project" for a project linked to a note.
type GraphEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
	Type   string `json:"type"`
}

// Graph is the full notes graph: notes, tasks, and projects as nodes, with
// note_links and note_id foreign keys as edges.
type Graph struct {
	Nodes []GraphNode `json:"nodes"`
	Edges []GraphEdge `json:"edges"`
}

type EmbeddingRecord struct {
	ID        string
	Embedding []byte
}

type EmbeddingRepository interface {
	Repository
	StoreEmbedding(ctx context.Context, noteID string, embedding []byte) error
	FindAllEmbeddings(ctx context.Context) ([]EmbeddingRecord, error)
}
