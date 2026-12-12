package sqlite

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/event"
	"github.com/jmoiron/sqlx"
)

type EventRepo struct{ db *sqlx.DB }

func NewEventRepo(db *sqlx.DB) *EventRepo { return &EventRepo{db: db} }

func (r *EventRepo) FindAll(ctx context.Context) ([]event.Event, error) {
	filter, args := ownerFilter(ctx, "")
	events := make([]event.Event, 0)
	err := r.db.SelectContext(ctx, &events,
		`SELECT * FROM events WHERE 1=1`+filter+` ORDER BY start_at ASC`, args...)
	return events, err
}

func (r *EventRepo) FindByRange(ctx context.Context, from, to time.Time) ([]event.Event, error) {
	filter, args := ownerFilter(ctx, "")
	events := make([]event.Event, 0)
	err := r.db.SelectContext(ctx, &events,
		`SELECT * FROM events WHERE start_at >= ? AND start_at <= ?`+filter+` ORDER BY start_at ASC`,
		append([]any{from, to}, args...)...,
	)
	return events, err
}

func (r *EventRepo) FindByID(ctx context.Context, id string) (*event.Event, error) {
	filter, args := ownerFilter(ctx, "")
	var e event.Event
	err := r.db.GetContext(ctx, &e, `SELECT * FROM events WHERE id = ?`+filter,
		append([]any{id}, args...)...)
	return &e, err
}

func (r *EventRepo) Create(ctx context.Context, e *event.Event) error {
	if e.ID == "" {
		e.ID = uuid.NewString()
	}
	e.UserID = ownerID(ctx)
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO events (id, title, description, start_at, end_at, all_day, color, created_at, updated_at, user_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		e.ID, e.Title, e.Description, e.StartAt, e.EndAt, e.AllDay, e.Color, e.CreatedAt, e.UpdatedAt, ownerID(ctx),
	)
	return err
}

func (r *EventRepo) Update(ctx context.Context, e *event.Event) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `
		UPDATE events SET title=?, description=?, start_at=?, end_at=?, all_day=?, color=?, updated_at=?
		WHERE id=?`+filter,
		append([]any{e.Title, e.Description, e.StartAt, e.EndAt, e.AllDay, e.Color, time.Now(), e.ID}, args...)...,
	)
	return err
}

func (r *EventRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM events WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return err
}
