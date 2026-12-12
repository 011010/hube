package sqlite

import (
	"context"
	"testing"

	"github.com/husari/hube/internal/domain/project"
	"github.com/husari/hube/internal/domain/task"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestOwnership_Tasks is the template every owned entity follows: a user's
// rows are invisible and immutable to another user, even by id.
func TestOwnership_Tasks(t *testing.T) {
	db, ctxA, ctxB, idA, _ := twoUsers(t)
	repo := NewTaskRepo(db)

	mine := &task.Task{Title: "alice's task", Priority: task.PriorityMedium, Status: task.StatusTodo}
	require.NoError(t, repo.Create(ctxA, mine))
	assert.Equal(t, idA, *mine.UserID, "create stamps the caller as owner")

	// Listing is scoped.
	listA, err := repo.FindAll(ctxA)
	require.NoError(t, err)
	assert.Len(t, listA, 1)
	listB, err := repo.FindAll(ctxB)
	require.NoError(t, err)
	assert.Empty(t, listB)

	// Reading by id across users behaves like a missing row.
	_, err = repo.FindByID(ctxB, mine.ID)
	assert.Error(t, err)

	// Updating and deleting across users affect nothing.
	stolen := *mine
	stolen.Title = "hijacked"
	require.NoError(t, repo.Update(ctxB, &stolen))
	after, err := repo.FindByID(ctxA, mine.ID)
	require.NoError(t, err)
	assert.Equal(t, "alice's task", after.Title)

	require.NoError(t, repo.Delete(ctxB, mine.ID))
	still, err := repo.FindByID(ctxA, mine.ID)
	require.NoError(t, err)
	assert.Equal(t, mine.ID, still.ID)

	// System mode (no identity) sees everything, for backfills/scheduler.
	system, err := repo.FindAll(context.Background())
	require.NoError(t, err)
	assert.Len(t, system, 1)
}

// TestOwnership_ProjectFilterScoped ensures a filter query cannot leak rows
// through a shared project id.
func TestOwnership_ProjectFilterScoped(t *testing.T) {
	db, ctxA, ctxB, _, _ := twoUsers(t)
	repo := NewTaskRepo(db)
	projects := NewProjectRepo(db)

	shared := &project.Project{Name: "shared"}
	require.NoError(t, projects.Create(ctxA, shared))
	projectID := shared.ID

	require.NoError(t, repo.Create(ctxA, &task.Task{Title: "a", ProjectID: &projectID, Status: task.StatusTodo, Priority: task.PriorityLow}))
	require.NoError(t, repo.Create(ctxB, &task.Task{Title: "b", ProjectID: &projectID, Status: task.StatusTodo, Priority: task.PriorityLow}))

	listA, err := repo.FindByProject(ctxA, projectID)
	require.NoError(t, err)
	require.Len(t, listA, 1)
	assert.Equal(t, "a", listA[0].Title)

	listB, err := repo.FindByProject(ctxB, projectID)
	require.NoError(t, err)
	require.Len(t, listB, 1)
	assert.Equal(t, "b", listB[0].Title)
}
