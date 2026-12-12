package sqlite

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/diagram"
	"github.com/jmoiron/sqlx"
)

type DiagramRepo struct{ db *sqlx.DB }

func NewDiagramRepo(db *sqlx.DB) *DiagramRepo { return &DiagramRepo{db: db} }

func (r *DiagramRepo) FindAll(ctx context.Context) ([]diagram.Diagram, error) {
	filter, args := ownerFilter(ctx, "")
	items := make([]diagram.Diagram, 0)
	err := r.db.SelectContext(ctx, &items,
		`SELECT * FROM diagrams WHERE 1=1`+filter+` ORDER BY updated_at DESC`, args...)
	return items, err
}

func (r *DiagramRepo) FindByID(ctx context.Context, id string) (*diagram.Diagram, error) {
	filter, args := ownerFilter(ctx, "")
	var d diagram.Diagram
	err := r.db.GetContext(ctx, &d, `SELECT * FROM diagrams WHERE id = ?`+filter,
		append([]any{id}, args...)...)
	return &d, err
}

func (r *DiagramRepo) Create(ctx context.Context, d *diagram.Diagram) error {
	if d.ID == "" {
		d.ID = uuid.NewString()
	}
	d.UserID = ownerID(ctx)
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO diagrams (id, name, nodes, edges, created_at, updated_at, user_id)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		d.ID, d.Name, d.Nodes, d.Edges, d.CreatedAt, d.UpdatedAt, ownerID(ctx),
	)
	return err
}

func (r *DiagramRepo) Update(ctx context.Context, d *diagram.Diagram) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `
		UPDATE diagrams SET name=?, nodes=?, edges=?, updated_at=? WHERE id=?`+filter,
		append([]any{d.Name, d.Nodes, d.Edges, time.Now(), d.ID}, args...)...,
	)
	return err
}

func (r *DiagramRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM diagrams WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return err
}
