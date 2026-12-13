package sqlite

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/dateonly"
	"github.com/husari/hube/internal/domain/identity"
	"github.com/husari/hube/internal/domain/task"
	"github.com/jmoiron/sqlx"
)

type TaskRepo struct{ db *sqlx.DB }

func NewTaskRepo(db *sqlx.DB) *TaskRepo { return &TaskRepo{db: db} }

// ownerID returns the caller's id for INSERTs, or nil in system mode so the
// column stores NULL instead of an empty string that would violate the
// user_id foreign key. Entities carry *string for the same reason: NULL means
// "no owner" (system rows).
func ownerID(ctx context.Context) *string {
	if id := identity.ID(ctx); id != "" {
		return &id
	}
	return nil
}

// ownerFilter returns the SQL fragment and args that restrict a query to the
// caller's rows. System mode (no identity in the context) applies no filter.
// The legacy token also sees unowned rows (user_id NULL): they predate
// accounts, and single-token mode must keep showing them.
func ownerFilter(ctx context.Context, alias string) (string, []any) {
	u, ok := identity.UserFrom(ctx)
	if !ok || u.ID == "" {
		return "", nil
	}
	prefix := ""
	if alias != "" {
		prefix = alias + "."
	}
	if u.Legacy {
		return " AND (" + prefix + "user_id = ? OR " + prefix + "user_id IS NULL)", []any{u.ID}
	}
	return " AND " + prefix + "user_id = ?", []any{u.ID}
}

// canonicalizeDates reduces each task's due date to the bare calendar day the
// API writes. The modernc driver parses a column declared DATE/DATETIME into a
// time.Time, so a stored day comes back as an RFC3339 timestamp; without this,
// a read would not match the value that was written.
func canonicalizeDates(tasks []task.Task) {
	for i := range tasks {
		tasks[i].DueDate = dateonly.Canonicalize(tasks[i].DueDate)
	}
}

func (r *TaskRepo) FindAll(ctx context.Context) ([]task.Task, error) {
	filter, args := ownerFilter(ctx, "")
	tasks := make([]task.Task, 0)
	err := r.db.SelectContext(ctx, &tasks,
		`SELECT * FROM tasks WHERE 1=1`+filter+` ORDER BY created_at DESC`, args...)
	canonicalizeDates(tasks)
	return tasks, err
}

func (r *TaskRepo) FindByProject(ctx context.Context, projectID string) ([]task.Task, error) {
	filter, args := ownerFilter(ctx, "")
	tasks := make([]task.Task, 0)
	err := r.db.SelectContext(ctx, &tasks,
		`SELECT * FROM tasks WHERE project_id = ?`+filter+` ORDER BY created_at DESC`,
		append([]any{projectID}, args...)...)
	canonicalizeDates(tasks)
	return tasks, err
}

func (r *TaskRepo) FindByID(ctx context.Context, id string) (*task.Task, error) {
	filter, args := ownerFilter(ctx, "")
	var t task.Task
	err := r.db.GetContext(ctx, &t, `SELECT * FROM tasks WHERE id = ?`+filter,
		append([]any{id}, args...)...)
	if err == nil {
		t.DueDate = dateonly.Canonicalize(t.DueDate)
	}
	return &t, err
}

func (r *TaskRepo) Create(ctx context.Context, t *task.Task) error {
	if t.ID == "" {
		t.ID = uuid.NewString()
	}
	t.UserID = ownerID(ctx)
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO tasks (id, title, description, priority, status, due_date, project_id, note_id, recurrence, last_recurred_at, created_at, updated_at, user_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		t.ID, t.Title, t.Description, t.Priority, t.Status, t.DueDate, t.ProjectID, t.NoteID, t.Recurrence, t.LastRecurredAt, t.CreatedAt, t.UpdatedAt, ownerID(ctx),	)
	return err
}

func (r *TaskRepo) Update(ctx context.Context, t *task.Task) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `
		UPDATE tasks SET title=?, description=?, priority=?, status=?, due_date=?, project_id=?, note_id=?, recurrence=?, last_recurred_at=?, updated_at=?
		WHERE id=?`+filter,
		append([]any{t.Title, t.Description, t.Priority, t.Status, t.DueDate, t.ProjectID, t.NoteID, t.Recurrence, t.LastRecurredAt, time.Now(), t.ID}, args...)...,
	)
	return err
}

func (r *TaskRepo) FindRecurring(ctx context.Context) ([]task.Task, error) {
	filter, args := ownerFilter(ctx, "")
	items := make([]task.Task, 0)
	err := r.db.SelectContext(ctx, &items,
		`SELECT * FROM tasks WHERE recurrence != '' AND status = 'done'`+filter, args...)
	canonicalizeDates(items)
	return items, err
}

func (r *TaskRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM tasks WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return err
}
