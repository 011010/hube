package folder

import (
	"context"
	"errors"

	"github.com/husari/hube/internal/domain/folder"
)

var ErrParentNotFound = errors.New("parent folder not found")

type Service struct{ repo folder.Repository }

func NewService(repo folder.Repository) *Service { return &Service{repo: repo} }

func (s *Service) List(ctx context.Context) ([]folder.Folder, error) {
	return s.repo.FindAll(ctx)
}

func (s *Service) Get(ctx context.Context, id string) (*folder.Folder, error) {
	return s.repo.FindByID(ctx, id)
}

func (s *Service) Create(ctx context.Context, f *folder.Folder) error {
	if err := s.checkParent(ctx, f.ParentID, ""); err != nil {
		return err
	}
	return s.repo.Create(ctx, f)
}

func (s *Service) Update(ctx context.Context, f *folder.Folder) error {
	if err := s.checkParent(ctx, f.ParentID, f.ID); err != nil {
		return err
	}
	return s.repo.Update(ctx, f)
}

func (s *Service) Delete(ctx context.Context, id string) error {
	return s.repo.Delete(ctx, id)
}

// checkParent rejects a parent the caller cannot see, or the folder itself.
// folders.parent_id cascades on delete, so an unowned parent would let another
// user's delete remove this folder.
func (s *Service) checkParent(ctx context.Context, parentID *string, selfID string) error {
	if parentID == nil || *parentID == "" {
		return nil
	}
	if *parentID == selfID {
		return ErrParentNotFound
	}
	parent, err := s.repo.FindByID(ctx, *parentID)
	if err != nil || parent == nil {
		return ErrParentNotFound
	}
	return nil
}
