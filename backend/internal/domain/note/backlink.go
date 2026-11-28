package note

// Backlink is a note that references the target note, either through a
// resolved note_links row or a plain-text mention in its content.
type Backlink struct {
	NoteID   string `json:"note_id" db:"note_id"`
	Title    string `json:"title"    db:"title"`
	Snippet  string `json:"snippet"`
	Resolved bool   `json:"resolved"`
}
