package sqlite

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/domain/folder"
	"github.com/jmoiron/sqlx"
)

type FolderRepo struct{ db *sqlx.DB }

func NewFolderRepo(db *sqlx.DB) *FolderRepo { return &FolderRepo{db: db} }

func (r *FolderRepo) FindAll(ctx context.Context) ([]folder.Folder, error) {
	filter, args := ownerFilter(ctx, "")
	folders := make([]folder.Folder, 0)
	return folders, r.db.SelectContext(ctx, &folders,
		`SELECT id,user_id,name,parent_id,created_at,updated_at FROM folders WHERE 1=1`+filter+` ORDER BY name`, args...)
}

func (r *FolderRepo) FindByID(ctx context.Context, id string) (*folder.Folder, error) {
	filter, args := ownerFilter(ctx, "")
	var f folder.Folder
	if err := r.db.GetContext(ctx, &f,
		`SELECT id,user_id,name,parent_id,created_at,updated_at FROM folders WHERE id=?`+filter,
		append([]any{id}, args...)...); err != nil {
		return nil, err
	}
	return &f, nil
}

// checkParent rejects a parent_id that the child's owner cannot see. Without
// this, folders.parent_id's ON DELETE CASCADE would let one user's delete
// remove another user's folder. owner is the child's user_id (nil in system
// mode, where only unowned parents are allowed).
func (r *FolderRepo) checkParent(ctx context.Context, parentID *string, owner *string) error {
	if parentID == nil || *parentID == "" {
		return nil
	}
	var n int
	if err := r.db.GetContext(ctx, &n,
		`SELECT COUNT(*) FROM folders WHERE id = ? AND user_id IS ?`, *parentID, owner); err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("parent folder not found")
	}
	return nil
}

func (r *FolderRepo) Create(ctx context.Context, f *folder.Folder) error {
	if f.ID == "" {
		f.ID = uuid.NewString()
	}
	f.UserID = ownerID(ctx)
	if err := r.checkParent(ctx, f.ParentID, f.UserID); err != nil {
		return err
	}
	now := time.Now()
	f.CreatedAt = now
	f.UpdatedAt = now
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO folders(id,name,parent_id,created_at,updated_at,user_id) VALUES(?,?,?,?,?,?)`,
		f.ID, f.Name, f.ParentID, f.CreatedAt, f.UpdatedAt, ownerID(ctx),
	)
	return err
}

func (r *FolderRepo) Update(ctx context.Context, f *folder.Folder) error {
	owner := ownerID(ctx)
	if err := r.checkParent(ctx, f.ParentID, owner); err != nil {
		return err
	}
	filter, args := ownerFilter(ctx, "")
	f.UpdatedAt = time.Now()
	_, err := r.db.ExecContext(ctx,
		`UPDATE folders SET name=?,parent_id=?,updated_at=? WHERE id=?`+filter,
		append([]any{f.Name, f.ParentID, f.UpdatedAt, f.ID}, args...)...,
	)
	return err
}

func (r *FolderRepo) Delete(ctx context.Context, id string) error {
	filter, args := ownerFilter(ctx, "")
	_, err := r.db.ExecContext(ctx, `DELETE FROM folders WHERE id=?`+filter,
		append([]any{id}, args...)...)
	return err
}
