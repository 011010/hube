package folder

import "context"

type Repository interface {
	FindAll(ctx context.Context) ([]Folder, error)
	FindByID(ctx context.Context, id string) (*Folder, error)
	Create(ctx context.Context, f *Folder) error
	Update(ctx context.Context, f *Folder) error
	Delete(ctx context.Context, id string) error
}
