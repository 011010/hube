package user

import "context"

// Repository persists accounts.
type Repository interface {
	FindAll(ctx context.Context) ([]User, error)
	FindByID(ctx context.Context, id string) (*User, error)
	FindByUsername(ctx context.Context, username string) (*User, error)
	Count(ctx context.Context) (int, error)
	CountAdmins(ctx context.Context) (int, error)
	Create(ctx context.Context, u *User) error
	Update(ctx context.Context, u *User) error
	// DeleteOwnedData removes everything a user owns across the owned tables.
	// Ownership columns have no foreign key, so deletion must be explicit.
	DeleteOwnedData(ctx context.Context, userID string) error
	Delete(ctx context.Context, id string) error
}

// SessionRepository persists opaque sessions.
type SessionRepository interface {
	Create(ctx context.Context, s *Session) error
	FindByTokenHash(ctx context.Context, tokenHash string) (*Session, error)
	Delete(ctx context.Context, tokenHash string) error
	DeleteByUser(ctx context.Context, userID string) error
	DeleteExpired(ctx context.Context) error
}
