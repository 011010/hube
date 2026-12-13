package sqlite

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/wishlist"
	"github.com/jmoiron/sqlx"
)

type WishlistRepo struct{ db *sqlx.DB }

func NewWishlistRepo(db *sqlx.DB) *WishlistRepo { return &WishlistRepo{db: db} }

func (r *WishlistRepo) FindAll(ctx context.Context) ([]wishlist.Item, error) {
	filter, args := ownerFilter(ctx, "")
	items := make([]wishlist.Item, 0)
	err := r.db.SelectContext(ctx, &items,
		`SELECT * FROM wishlist_items WHERE 1=1`+filter+` ORDER BY created_at DESC`, args...)
	return items, err
}

func (r *WishlistRepo) FindByID(ctx context.Context, id string) (*wishlist.Item, error) {
	filter, args := ownerFilter(ctx, "")
	var item wishlist.Item
	err := r.db.GetContext(ctx, &item, `SELECT * FROM wishlist_items WHERE id = ?`+filter,
		append([]any{id}, args...)...)
	return &item, err
}

func (r *WishlistRepo) Create(ctx context.Context, item *wishlist.Item) error {
	if item.ID == "" {
		item.ID = uuid.NewString()
	}
	item.UserID = ownerID(ctx)
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO wishlist_items
			(id, name, description, url, store, target_price, current_price, currency, priority, status, notes, created_at, updated_at, user_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		item.ID, item.Name, item.Description, item.URL, item.Store,
		item.TargetPrice, item.CurrentPrice, item.Currency,
		item.Priority, item.Status, item.Notes,
		item.CreatedAt, item.UpdatedAt, ownerID(ctx),
	)
	return err
}

func (r *WishlistRepo) Update(ctx context.Context, item *wishlist.Item) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `
		UPDATE wishlist_items SET
			name=?, description=?, url=?, store=?, target_price=?, current_price=?,
			currency=?, priority=?, status=?, notes=?, updated_at=?
		WHERE id=?`+filter,
		append([]any{
			item.Name, item.Description, item.URL, item.Store,
			item.TargetPrice, item.CurrentPrice, item.Currency,
			item.Priority, item.Status, item.Notes,
			time.Now(), item.ID,
		}, args...)...,
	)
	return err
}

func (r *WishlistRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM wishlist_items WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return err
}
