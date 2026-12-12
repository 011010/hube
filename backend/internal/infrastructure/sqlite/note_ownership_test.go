package sqlite

import (
	"context"
	"testing"

	"github.com/husari/hube/internal/domain/folder"
	"github.com/husari/hube/internal/domain/note"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOwnership_Notes(t *testing.T) {
	db, ctxA, ctxB, _, _ := twoUsers(t)
	repo := NewNoteRepo(db)

	a := &note.Note{Title: "alice's plan", Content: "secret plan", Status: note.StatusDraft}
	require.NoError(t, repo.Create(ctxA, a))
	b := &note.Note{Title: "bob's plan", Content: "other plan", Status: note.StatusDraft}
	require.NoError(t, repo.Create(ctxB, b))

	// Listing is scoped.
	listA, err := repo.FindAll(ctxA, nil)
	require.NoError(t, err)
	require.Len(t, listA, 1)
	assert.Equal(t, a.ID, listA[0].ID)

	// Reading by id across users is a miss.
	got, err := repo.FindByID(ctxB, a.ID)
	require.NoError(t, err)
	assert.Nil(t, got)

	// Full-text search only returns the caller's notes.
	found, err := repo.Search(ctxB, "plan")
	require.NoError(t, err)
	require.Len(t, found, 1)
	assert.Equal(t, b.ID, found[0].ID)

	// Updating and deleting across users affect nothing.
	stolen := *a
	stolen.Title = "hijacked"
	require.NoError(t, repo.Update(ctxB, &stolen))
	after, err := repo.FindByID(ctxA, a.ID)
	require.NoError(t, err)
	assert.Equal(t, "alice's plan", after.Title)

	require.NoError(t, repo.Delete(ctxB, a.ID))
	still, err := repo.FindByID(ctxA, a.ID)
	require.NoError(t, err)
	assert.NotNil(t, still)

	// Properties are owner-checked through the note.
	err = repo.SetProperties(ctxB, a.ID, []note.Property{{Key: "k", Type: note.PropertyText, Value: "v"}})
	assert.Error(t, err)
	require.NoError(t, repo.SetProperties(ctxA, a.ID, []note.Property{{Key: "k", Type: note.PropertyText, Value: "v"}}))
}

func TestOwnership_NoteLinksAndGraph(t *testing.T) {
	db, ctxA, ctxB, _, _ := twoUsers(t)
	repo := NewNoteRepo(db)

	// Two notes per user: a link inside alice's notes must resolve only to
	// alice's target, even when bob has a note with the same title.
	target := &note.Note{Title: "Shared title", Status: note.StatusDraft}
	require.NoError(t, repo.Create(ctxA, target))
	source := &note.Note{Title: "source", Status: note.StatusDraft, Blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"see [[Shared title]]"}]}]}`}
	require.NoError(t, repo.Create(ctxA, source))

	bobTarget := &note.Note{Title: "Shared title", Status: note.StatusDraft}
	require.NoError(t, repo.Create(ctxB, bobTarget))
	bobSource := &note.Note{Title: "bob source", Status: note.StatusDraft, Blocks: `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"see [[Shared title]]"}]}]}`}
	require.NoError(t, repo.Create(ctxB, bobSource))

	linksA, err := repo.FindAllLinks(ctxA)
	require.NoError(t, err)
	require.Len(t, linksA, 1)
	assert.Equal(t, source.ID, linksA[0].NoteID)
	assert.Equal(t, target.ID, linksA[0].TargetNoteID, "the link must resolve inside alice's notes")

	graphB, err := repo.Graph(ctxB)
	require.NoError(t, err)
	ids := make([]string, 0, len(graphB.Nodes))
	for _, n := range graphB.Nodes {
		ids = append(ids, n.ID)
	}
	assert.Contains(t, ids, "note:"+bobTarget.ID)
	assert.NotContains(t, ids, "note:"+target.ID)

	// Backlinks never cross users.
	backlinks, err := repo.FindBacklinks(ctxB, target.ID)
	require.NoError(t, err)
	assert.Empty(t, backlinks)
}

func TestOwnership_Folders(t *testing.T) {
	db, ctxA, ctxB, _, _ := twoUsers(t)
	repo := NewFolderRepo(db)

	parent := &folder.Folder{Name: "alice's folder"}
	require.NoError(t, repo.Create(ctxA, parent))

	// Bob cannot attach his folder to alice's parent: the cascade on delete
	// would otherwise let alice's delete remove bob's folder.
	err := repo.Create(ctxB, &folder.Folder{Name: "child", ParentID: &parent.ID})
	assert.Error(t, err)

	bobParent := &folder.Folder{Name: "bob's folder"}
	require.NoError(t, repo.Create(ctxB, bobParent))
	child := &folder.Folder{Name: "bob's child", ParentID: &bobParent.ID}
	require.NoError(t, repo.Create(ctxB, child))

	// Bob cannot read alice's folder by id.
	got, err := repo.FindByID(ctxB, parent.ID)
	assert.Error(t, err)
	assert.Nil(t, got)

	// Deleting alice's folder leaves bob's tree intact.
	require.NoError(t, repo.Delete(ctxA, parent.ID))
	kept, err := repo.FindByID(ctxB, child.ID)
	require.NoError(t, err)
	assert.Equal(t, child.ID, kept.ID)

	remaining, err := repo.FindAll(context.Background())
	require.NoError(t, err)
	assert.Len(t, remaining, 2, "only bob's folder and child survive")
}
