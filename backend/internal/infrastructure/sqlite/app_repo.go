package sqlite

import (
	"context"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/app"
	"github.com/jmoiron/sqlx"
)

type AppRepo struct{ db *sqlx.DB }

func NewAppRepo(db *sqlx.DB) *AppRepo { return &AppRepo{db: db} }

func (r *AppRepo) FindAll(ctx context.Context) ([]app.App, error) {
	filter, args := ownerFilter(ctx, "")
	apps := make([]app.App, 0)
	err := r.db.SelectContext(ctx, &apps,
		`SELECT * FROM apps WHERE active=1`+filter+` ORDER BY sort_order ASC`, args...)
	return apps, err
}

func (r *AppRepo) FindByID(ctx context.Context, id string) (*app.App, error) {
	filter, args := ownerFilter(ctx, "")
	var a app.App
	err := r.db.GetContext(ctx, &a, `SELECT * FROM apps WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return &a, err
}

func (r *AppRepo) Create(ctx context.Context, a *app.App) error {
	if a.ID == "" {
		a.ID = uuid.NewString()
	}
	a.UserID = ownerID(ctx)
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO apps (id, name, description, url, icon, color, sort_order, active, user_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		a.ID, a.Name, a.Description, a.URL, a.Icon, a.Color, a.SortOrder, a.Active, ownerID(ctx),
	)
	return err
}

func (r *AppRepo) Update(ctx context.Context, a *app.App) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `
		UPDATE apps SET name=?, description=?, url=?, icon=?, color=?, sort_order=?, active=?
		WHERE id=?`+filter,
		append([]any{a.Name, a.Description, a.URL, a.Icon, a.Color, a.SortOrder, a.Active, a.ID}, args...)...,
	)
	return err
}

func (r *AppRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM apps WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return err
}
