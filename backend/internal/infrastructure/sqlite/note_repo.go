package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/note"
	"github.com/jmoiron/sqlx"
)

type NoteRepo struct{ db *sqlx.DB }

func NewNoteRepo(db *sqlx.DB) *NoteRepo { return &NoteRepo{db: db} }

type noteRow struct {
	ID        string    `db:"id"`
	UserID    *string   `db:"user_id"`
	Title     string    `db:"title"`
	Content   string    `db:"content"`
	Blocks    string    `db:"blocks"`
	Status    string    `db:"status"`
	FolderID  *string   `db:"folder_id"`
	CreatedAt time.Time `db:"created_at"`
	UpdatedAt time.Time `db:"updated_at"`
}

func walkNode(node map[string]any, out *[]string) {
	if text, ok := node["text"].(string); ok {
		*out = append(*out, text)
	}
	if children, ok := node["content"].([]any); ok {
		for _, child := range children {
			if childMap, ok := child.(map[string]any); ok {
				walkNode(childMap, out)
			}
		}
	}
}

var linkPattern = regexp.MustCompile(`\[\[(.+?)\]\]`)

// extractLinks parses `[[Title]]` references out of a note's blocks JSON,
// returning the referenced titles in first-seen order with duplicates removed.
// It walks text nodes rather than scanning the raw JSON so escaped characters
// (R\u0026D, quotes, backslashes) are decoded and node attributes are ignored.
func extractLinks(blocks string) []string {
	if blocks == "" {
		return nil
	}
	var doc map[string]any
	if err := json.Unmarshal([]byte(blocks), &doc); err != nil {
		return nil
	}
	var parts []string
	walkNode(doc, &parts)
	matches := linkPattern.FindAllStringSubmatch(strings.Join(parts, " "), -1)
	if len(matches) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(matches))
	titles := make([]string, 0, len(matches))
	for _, m := range matches {
		title := strings.TrimSpace(m[1])
		if title == "" {
			continue
		}
		if _, ok := seen[title]; ok {
			continue
		}
		seen[title] = struct{}{}
		titles = append(titles, title)
	}
	return titles
}

func blocksToText(blocks string) (string, error) {
	if blocks == "" {
		return "", nil
	}
	var doc map[string]any
	if err := json.Unmarshal([]byte(blocks), &doc); err != nil {
		return "", err
	}
	var parts []string
	walkNode(doc, &parts)
	return strings.Join(parts, " "), nil
}

// snippetWindow is part of the backlink API contract: a snippet keeps at most
// 80 runes on each side of the mention, and an ellipsis marks either cut.
const snippetWindow = 80

// mentionNeedle returns the folded "[[<title>]]" text used both to locate a
// mention and to match one during the backlink scan.
func mentionNeedle(title string) []rune {
	return []rune(strings.ToLower("[[" + title + "]]"))
}

// linkSnippet returns up to 80 runes on each side of the first
// case-insensitive occurrence of "[[<title>]]" in content, ellipsized.
// When the mention is gone (e.g. the target was renamed), it falls back to
// the ellipsized head of the content.
func linkSnippet(content, title string) string {
	runes := []rune(content)
	needle := mentionNeedle(title)

	start, found := indexFold(runes, needle)
	if !found {
		to := len(runes)
		if to > snippetWindow {
			to = snippetWindow
		}
		snippet := string(runes[:to])
		if to < len(runes) {
			snippet += "…"
		}
		return snippet
	}

	from := start - snippetWindow
	if from < 0 {
		from = 0
	}
	to := start + len(needle) + snippetWindow
	if to > len(runes) {
		to = len(runes)
	}

	snippet := string(runes[from:to])
	if from > 0 {
		snippet = "…" + snippet
	}
	if to < len(runes) {
		snippet += "…"
	}
	return snippet
}

// indexFold returns the rune index of the first case-insensitive occurrence
// of needle in haystack. needle must already be lowercased. The haystack is
// folded once up front instead of re-lowering it at every offset.
func indexFold(haystack, needle []rune) (int, bool) {
	if len(needle) == 0 || len(needle) > len(haystack) {
		return 0, false
	}
	folded := make([]rune, len(haystack))
	for i, r := range haystack {
		folded[i] = unicode.ToLower(r)
	}
	for i := 0; i+len(needle) <= len(folded); i++ {
		match := true
		for j := range needle {
			if folded[i+j] != needle[j] {
				match = false
				break
			}
		}
		if match {
			return i, true
		}
	}
	return 0, false
}

func (r *NoteRepo) loadTags(ctx context.Context, noteID string) ([]string, error) {
	tags := make([]string, 0)
	return tags, r.db.SelectContext(ctx, &tags, `SELECT tag FROM note_tags WHERE note_id = ? ORDER BY tag`, noteID)
}

type propertyRow struct {
	NoteID string `db:"note_id"`
	Key    string `db:"key"`
	Type   string `db:"type"`
	Value  string `db:"value"`
}

func (r *NoteRepo) loadProperties(ctx context.Context, noteID string) ([]note.Property, error) {
	rows := make([]propertyRow, 0)
	err := r.db.SelectContext(ctx, &rows,
		`SELECT note_id,key,type,value FROM note_properties WHERE note_id = ? ORDER BY key`, noteID)
	if err != nil {
		return nil, err
	}
	return decodeProperties(rows)
}

func decodeProperties(rows []propertyRow) ([]note.Property, error) {
	props := make([]note.Property, 0, len(rows))
	for _, row := range rows {
		var value any
		if err := json.Unmarshal([]byte(row.Value), &value); err != nil {
			return nil, fmt.Errorf("decode property %s: %w", row.Key, err)
		}
		props = append(props, note.Property{Key: row.Key, Type: row.Type, Value: value})
	}
	return props, nil
}

const propertiesBatchSize = 500

func (r *NoteRepo) loadPropertiesBatch(ctx context.Context, ids []string) (map[string][]note.Property, error) {
	out := make(map[string][]note.Property, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	for start := 0; start < len(ids); start += propertiesBatchSize {
		end := start + propertiesBatchSize
		if end > len(ids) {
			end = len(ids)
		}
		query, args, err := sqlx.In(
			`SELECT note_id,key,type,value FROM note_properties WHERE note_id IN (?) ORDER BY note_id, key`, ids[start:end])
		if err != nil {
			return nil, err
		}
		rows := make([]propertyRow, 0)
		if err := r.db.SelectContext(ctx, &rows, r.db.Rebind(query), args...); err != nil {
			return nil, err
		}
		grouped := make(map[string][]propertyRow)
		for _, row := range rows {
			grouped[row.NoteID] = append(grouped[row.NoteID], row)
		}
		for id, group := range grouped {
			props, err := decodeProperties(group)
			if err != nil {
				return nil, err
			}
			out[id] = props
		}
	}
	return out, nil
}

// withProperties assigns props to n, guaranteeing a non-nil slice so JSON
// responses marshal an empty array instead of null.
func withProperties(n *note.Note, props []note.Property) {
	if props == nil {
		props = []note.Property{}
	}
	n.Properties = props
}

// SetProperties replaces a note's properties and bumps the note's updated_at
// in the same transaction. A missing note yields an error wrapping
// sql.ErrNoRows, so a caller that raced with a delete can answer 404.
func (r *NoteRepo) SetProperties(ctx context.Context, noteID string, props []note.Property) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin properties tx: %w", err)
	}
	defer tx.Rollback()

	filter, args := ownerFilter(ctx, "")
	res, err := tx.ExecContext(ctx, `UPDATE notes SET updated_at = ? WHERE id = ?`+filter, append([]any{time.Now(), noteID}, args...)...)
	if err != nil {
		return fmt.Errorf("touch note: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("touch note rows: %w", err)
	}
	if affected == 0 {
		return fmt.Errorf("set properties: %w", sql.ErrNoRows)
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM note_properties WHERE note_id = ?`, noteID); err != nil {
		return fmt.Errorf("clear properties: %w", err)
	}
	for _, p := range props {
		encoded, err := json.Marshal(p.Value)
		if err != nil {
			return fmt.Errorf("encode property %s: %w", p.Key, err)
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO note_properties (note_id,key,type,value) VALUES (?,?,?,?)`,
			noteID, p.Key, p.Type, string(encoded)); err != nil {
			return fmt.Errorf("insert property %q: %w", p.Key, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit properties: %w", err)
	}
	return nil
}

// FindNoteIDByProperty returns the id of the first note holding the exact
// property value, or "" when none does. value is the JSON-encoded stored form.
func (r *NoteRepo) FindNoteIDByProperty(ctx context.Context, key, value string) (string, error) {
	filter, args := ownerFilter(ctx, "n")
	var noteID string
	err := r.db.GetContext(ctx, &noteID,
		`SELECT p.note_id FROM note_properties p JOIN notes n ON n.id = p.note_id
		 WHERE p.key = ? AND p.value = ?`+filter+` ORDER BY p.note_id LIMIT 1`,
		append([]any{key, value}, args...)...)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("find note by property %q: %w", key, err)
	}
	return noteID, nil
}

func (r *NoteRepo) toNote(ctx context.Context, row noteRow) (note.Note, error) {
	tags, err := r.loadTags(ctx, row.ID)
	if err != nil {
		return note.Note{}, err
	}
	return note.Note{
		ID:        row.ID,
		UserID:    row.UserID,
		Title:     row.Title,
		Content:   row.Content,
		Blocks:    row.Blocks,
		Status:    row.Status,
		FolderID:  row.FolderID,
		Tags:      tags,
		CreatedAt: row.CreatedAt,
		UpdatedAt: row.UpdatedAt,
	}, nil
}

func (r *NoteRepo) attachProperties(ctx context.Context, notes []note.Note) error {
	if len(notes) == 0 {
		return nil
	}
	ids := make([]string, len(notes))
	for i := range notes {
		ids[i] = notes[i].ID
	}
	propsByNote, err := r.loadPropertiesBatch(ctx, ids)
	if err != nil {
		return err
	}
	for i := range notes {
		withProperties(&notes[i], propsByNote[notes[i].ID])
	}
	return nil
}

func (r *NoteRepo) FindAll(ctx context.Context, folderID *string) ([]note.Note, error) {
	filter, args := ownerFilter(ctx, "")
	rows := make([]noteRow, 0)
	var err error
	if folderID == nil {
		err = r.db.SelectContext(ctx, &rows, `SELECT id,user_id,title,content,blocks,status,folder_id,created_at,updated_at FROM notes WHERE 1=1`+filter+` ORDER BY updated_at DESC`, args...)
	} else {
		err = r.db.SelectContext(ctx, &rows, `SELECT id,user_id,title,content,blocks,status,folder_id,created_at,updated_at FROM notes WHERE folder_id = ?`+filter+` ORDER BY updated_at DESC`, append([]any{*folderID}, args...)...)
	}
	if err != nil {
		return nil, err
	}
	notes := make([]note.Note, 0, len(rows))
	for _, row := range rows {
		n, err := r.toNote(ctx, row)
		if err != nil {
			return nil, err
		}
		notes = append(notes, n)
	}
	if err := r.attachProperties(ctx, notes); err != nil {
		return nil, err
	}
	return notes, nil
}

// FindLegacyBlocks returns notes whose blocks are empty after trimming and
// whose content has visible text. The backfill converts these once at boot.
func (r *NoteRepo) FindLegacyBlocks(ctx context.Context) ([]note.Note, error) {
	// Valid TipTap documents always contain an object brace; whitespace-only
	// or empty blocks do not. That keeps the scan small, while the exact
	// whitespace rule (tabs, newlines, NBSP, ...) is applied in Go because
	// SQLite's TRIM only strips the characters it is told about.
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

func (r *NoteRepo) FindByID(ctx context.Context, id string) (*note.Note, error) {
	filter, args := ownerFilter(ctx, "")
	var row noteRow
	err := r.db.GetContext(ctx, &row, `SELECT id,user_id,title,content,blocks,status,folder_id,created_at,updated_at FROM notes WHERE id = ?`+filter,
		append([]any{id}, args...)...)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	n, err := r.toNote(ctx, row)
	if err != nil {
		return nil, err
	}
	props, err := r.loadProperties(ctx, id)
	if err != nil {
		return nil, err
	}
	withProperties(&n, props)
	return &n, nil
}

func (r *NoteRepo) Search(ctx context.Context, query string) ([]note.Note, error) {
	if len(query) > 500 {
		query = query[:500]
	}
	filter, args := ownerFilter(ctx, "n")
	rows := make([]noteRow, 0)
	err := r.db.SelectContext(ctx, &rows, `
		SELECT n.id, n.user_id, n.title, n.content, n.blocks, n.status, n.folder_id, n.created_at, n.updated_at
		FROM notes n
		JOIN notes_fts ON notes_fts.rowid = n.rowid
		WHERE notes_fts MATCH ?`+filter+`
		ORDER BY rank
	`, append([]any{query + "*"}, args...)...)
	if err != nil {
		// FTS syntax errors are user input errors, not server faults.
		return []note.Note{}, nil
	}
	notes := make([]note.Note, 0, len(rows))
	for _, row := range rows {
		n, err := r.toNote(ctx, row)
		if err != nil {
			return nil, err
		}
		notes = append(notes, n)
	}
	if err := r.attachProperties(ctx, notes); err != nil {
		return nil, err
	}
	return notes, nil
}

func (r *NoteRepo) Create(ctx context.Context, n *note.Note) error {
	if n.ID == "" {
		n.ID = uuid.NewString()
	}
	if n.Blocks != "" {
		content, err := blocksToText(n.Blocks)
		if err != nil {
			return &note.ValidationError{Field: "blocks", Message: err.Error()}
		}
		n.Content = content
	}
	now := time.Now()
	n.CreatedAt = now
	n.UpdatedAt = now
	n.UserID = ownerID(ctx)
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO notes (id,title,content,blocks,status,folder_id,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?,?,?,?)`,
		n.ID, n.Title, n.Content, n.Blocks, n.Status, n.FolderID, n.CreatedAt, n.UpdatedAt, ownerID(ctx),
	)
	if err != nil {
		return err
	}
	if err := r.storeLinks(ctx, n.ID, n.Blocks); err != nil {
		return fmt.Errorf("store links: %w", err)
	}
	return r.SetTags(ctx, n.ID, n.Tags)
}

func (r *NoteRepo) Update(ctx context.Context, n *note.Note) error {
	if n.Blocks != "" {
		content, err := blocksToText(n.Blocks)
		if err != nil {
			return &note.ValidationError{Field: "blocks", Message: err.Error()}
		}
		n.Content = content
	}
	n.UpdatedAt = time.Now()
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx,
		`UPDATE notes SET title=?,content=?,blocks=?,status=?,folder_id=?,updated_at=? WHERE id=?`+filter,
		append([]any{n.Title, n.Content, n.Blocks, n.Status, n.FolderID, n.UpdatedAt, n.ID}, args...)...,
	)
	if err != nil {
		return err
	}
	if err := r.storeLinks(ctx, n.ID, n.Blocks); err != nil {
		return fmt.Errorf("store links: %w", err)
	}
	return r.SetTags(ctx, n.ID, n.Tags)
}

// BackfillBlocks stores converted blocks for a legacy note and refreshes its
// wikilinks in one transaction. Content and updated_at stay untouched: the
// user did not edit the note. A failed link refresh rolls the blocks back so
// the note remains legacy and is retried on the next boot.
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
		// A concurrent save already wrote valid blocks; never overwrite it.
		return note.ErrNotLegacy
	}
	if err := r.storeLinksWith(ctx, tx, noteID, blocks); err != nil {
		return err
	}
	return tx.Commit()
}

// storeLinks replaces the stored `[[Title]]` links for a note based on its
// current blocks content. Titles that do not resolve to an existing note, or
// that resolve back to the note itself, are silently skipped.
func (r *NoteRepo) storeLinks(ctx context.Context, noteID string, blocks string) error {
	return r.storeLinksWith(ctx, r.db, noteID, blocks)
}

// storeLinksWith is storeLinks against any executor so callers can include the
// link refresh in their own transaction.
func (r *NoteRepo) storeLinksWith(ctx context.Context, q sqlx.ExtContext, noteID string, blocks string) error {
	if _, err := q.ExecContext(ctx, `DELETE FROM note_links WHERE note_id = ?`, noteID); err != nil {
		return fmt.Errorf("clear links: %w", err)
	}
	titles := extractLinks(blocks)
	filter, args := ownerFilter(ctx, "")
	for _, title := range titles {
		var targetID string
		err := sqlx.GetContext(ctx, q, &targetID, `SELECT id FROM notes WHERE title = ?`+filter+` LIMIT 1`,
			append([]any{title}, args...)...)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return fmt.Errorf("resolve link title %q: %w", title, err)
		}
		if targetID == noteID {
			continue
		}
		if _, err := q.ExecContext(ctx, `INSERT OR IGNORE INTO note_links(note_id,target_note_id) VALUES(?,?)`, noteID, targetID); err != nil {
			return fmt.Errorf("insert link: %w", err)
		}
	}
	return nil
}

// FindAllLinks returns every stored note-to-note link, used to build the
// notes graph.
func (r *NoteRepo) FindAllLinks(ctx context.Context) ([]note.Link, error) {
	filter, args := ownerFilter(ctx, "n")
	links := make([]note.Link, 0)
	err := r.db.SelectContext(ctx, &links, `
		SELECT l.note_id, l.target_note_id
		FROM note_links l
		JOIN notes n ON n.id = l.note_id
		WHERE 1=1`+filter, args...)
	return links, err
}

type backlinkRow struct {
	NoteID  string `db:"note_id"`
	Title   string `db:"title"`
	Content string `db:"content"`
}

// FindBacklinks returns the notes that reference the given note: rows in
// note_links targeting it (resolved: true), plus notes whose content mentions
// "[[<title>]]" but have no note_links row (resolved: false). Mentions catch
// links written before their target existed, which storeLinks drops at write
// time. Deduped by note id with resolved winning; self-references excluded.
func (r *NoteRepo) FindBacklinks(ctx context.Context, noteID string) ([]note.Backlink, error) {
	filter, args := ownerFilter(ctx, "")
	var target struct {
		Title string `db:"title"`
	}
	err := r.db.GetContext(ctx, &target, `SELECT title FROM notes WHERE id = ?`+filter,
		append([]any{noteID}, args...)...)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load backlink target: %w", err)
	}

	backlinks := make([]note.Backlink, 0)
	seen := make(map[string]struct{})

	resolvedFilter, resolvedArgs := ownerFilter(ctx, "n")
	resolved := make([]backlinkRow, 0)
	if err := r.db.SelectContext(ctx, &resolved, `
		SELECT l.note_id, n.title, n.content
		FROM note_links l
		JOIN notes n ON n.id = l.note_id
		WHERE l.target_note_id = ?`+resolvedFilter+`
		ORDER BY n.title COLLATE NOCASE
	`, append([]any{noteID}, resolvedArgs...)...); err != nil {
		return nil, fmt.Errorf("load resolved backlinks: %w", err)
	}
	for _, row := range resolved {
		seen[row.NoteID] = struct{}{}
		backlinks = append(backlinks, note.Backlink{
			NoteID:   row.NoteID,
			Title:    row.Title,
			Snippet:  linkSnippet(row.Content, target.Title),
			Resolved: true,
		})
	}

	// LIKE only folds ASCII, while indexFold folds all Unicode. storeLinks
	// resolves titles case-sensitively, so this scan is the only recovery path
	// for a link written before its target existed; matching in Go keeps that
	// recovery working for non-ASCII titles too.
	mentions := make([]backlinkRow, 0)
	if err := r.db.SelectContext(ctx, &mentions, `
		SELECT id AS note_id, title, content
		FROM notes
		WHERE id != ?`+filter+`
		ORDER BY title COLLATE NOCASE
	`, append([]any{noteID}, args...)...); err != nil {
		return nil, fmt.Errorf("load backlink mentions: %w", err)
	}
	needle := mentionNeedle(target.Title)
	for _, row := range mentions {
		if _, ok := seen[row.NoteID]; ok {
			continue
		}
		if _, found := indexFold([]rune(row.Content), needle); !found {
			continue
		}
		seen[row.NoteID] = struct{}{}
		backlinks = append(backlinks, note.Backlink{
			NoteID:   row.NoteID,
			Title:    row.Title,
			Snippet:  linkSnippet(row.Content, target.Title),
			Resolved: false,
		})
	}

	return backlinks, nil
}

type graphEntityRow struct {
	ID     string `db:"id"`
	Label  string `db:"label"`
	NoteID string `db:"note_id"`
}

// Graph builds the full notes graph: every note as a node, plus tasks and
// projects that are linked to a note, with edges for [[Title]] note links
// and note_id foreign keys.
func (r *NoteRepo) Graph(ctx context.Context) (*note.Graph, error) {
	graph := &note.Graph{
		Nodes: make([]note.GraphNode, 0),
		Edges: make([]note.GraphEdge, 0),
	}

	noteRows := make([]struct {
		ID    string `db:"id"`
		Title string `db:"title"`
	}, 0)
	filter, args := ownerFilter(ctx, "")
	if err := r.db.SelectContext(ctx, &noteRows, `SELECT id, title FROM notes WHERE 1=1`+filter, args...); err != nil {
		return nil, fmt.Errorf("load notes for graph: %w", err)
	}
	for _, row := range noteRows {
		graph.Nodes = append(graph.Nodes, note.GraphNode{
			ID:    "note:" + row.ID,
			Label: row.Title,
			Type:  "note",
		})
	}

	links, err := r.FindAllLinks(ctx)
	if err != nil {
		return nil, fmt.Errorf("load links for graph: %w", err)
	}
	for _, l := range links {
		graph.Edges = append(graph.Edges, note.GraphEdge{
			Source: "note:" + l.NoteID,
			Target: "note:" + l.TargetNoteID,
			Type:   "link",
		})
	}

	taskRows := make([]graphEntityRow, 0)
	if err := r.db.SelectContext(ctx, &taskRows,
		`SELECT id, title AS label, note_id FROM tasks WHERE note_id IS NOT NULL`+filter, args...,
	); err != nil {
		return nil, fmt.Errorf("load tasks for graph: %w", err)
	}
	for _, row := range taskRows {
		graph.Nodes = append(graph.Nodes, note.GraphNode{
			ID:    "task:" + row.ID,
			Label: row.Label,
			Type:  "task",
		})
		graph.Edges = append(graph.Edges, note.GraphEdge{
			Source: "task:" + row.ID,
			Target: "note:" + row.NoteID,
			Type:   "task",
		})
	}

	projectRows := make([]graphEntityRow, 0)
	if err := r.db.SelectContext(ctx, &projectRows,
		`SELECT id, name AS label, note_id FROM projects WHERE note_id IS NOT NULL`+filter, args...,
	); err != nil {
		return nil, fmt.Errorf("load projects for graph: %w", err)
	}
	for _, row := range projectRows {
		graph.Nodes = append(graph.Nodes, note.GraphNode{
			ID:    "project:" + row.ID,
			Label: row.Label,
			Type:  "project",
		})
		graph.Edges = append(graph.Edges, note.GraphEdge{
			Source: "project:" + row.ID,
			Target: "note:" + row.NoteID,
			Type:   "project",
		})
	}

	return graph, nil
}

func (r *NoteRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM notes WHERE id = ?`+filter,
		append([]any{id}, args...)...)
	return err
}

func (r *NoteRepo) StoreEmbedding(ctx context.Context, noteID string, embedding []byte) error {
	_, err := r.db.ExecContext(ctx, `UPDATE notes SET embedding=? WHERE id=?`, string(embedding), noteID)
	return err
}

type noteEmbeddingRow struct {
	ID        string `db:"id"`
	Embedding string `db:"embedding"`
}

func (r *NoteRepo) FindAllEmbeddings(ctx context.Context) ([]note.EmbeddingRecord, error) {
	filter, args := ownerFilter(ctx, "")
	rows := make([]noteEmbeddingRow, 0)
	if err := r.db.SelectContext(ctx, &rows, `SELECT id, embedding FROM notes WHERE embedding != ''`+filter, args...); err != nil {
		return nil, err
	}
	result := make([]note.EmbeddingRecord, len(rows))
	for i, row := range rows {
		result[i] = note.EmbeddingRecord{ID: row.ID, Embedding: []byte(row.Embedding)}
	}
	return result, nil
}

func (r *NoteRepo) SetTags(ctx context.Context, noteID string, tags []string) error {
	if _, err := r.db.ExecContext(ctx, `DELETE FROM note_tags WHERE note_id = ?`, noteID); err != nil {
		return fmt.Errorf("clear tags: %w", err)
	}
	for _, tag := range tags {
		if _, err := r.db.ExecContext(ctx, `INSERT OR IGNORE INTO note_tags(note_id,tag) VALUES(?,?)`, noteID, tag); err != nil {
			return fmt.Errorf("insert tag: %w", err)
		}
	}
	return nil
}
