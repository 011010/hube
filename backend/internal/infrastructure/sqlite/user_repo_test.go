package sqlite

import (
	"context"
	"testing"
	"time"

	"github.com/husari/hube/internal/domain/user"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newUserTestDB(t *testing.T) *UserRepo {
	t.Helper()
	db, err := Open(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { db.Close() })
	return NewUserRepo(db)
}

func TestUserRepo_CRUD(t *testing.T) {
	repo := newUserTestDB(t)
	ctx := context.Background()

	require.Equal(t, 0, countUsers(t, repo, ctx))

	u := &user.User{Username: "husari", PasswordHash: "hash", IsAdmin: true}
	require.NoError(t, repo.Create(ctx, u))
	require.NotEmpty(t, u.ID)

	got, err := repo.FindByID(ctx, u.ID)
	require.NoError(t, err)
	assert.Equal(t, "husari", got.Username)
	assert.True(t, got.IsAdmin)

	// Usernames are case-insensitive.
	byName, err := repo.FindByUsername(ctx, "HUSARI")
	require.NoError(t, err)
	assert.Equal(t, u.ID, byName.ID)

	got.Username = "renamed"
	got.IsAdmin = false
	require.NoError(t, repo.Update(ctx, got))
	again, err := repo.FindByID(ctx, u.ID)
	require.NoError(t, err)
	assert.Equal(t, "renamed", again.Username)
	assert.False(t, again.IsAdmin)

	n, err := repo.CountAdmins(ctx)
	require.NoError(t, err)
	require.Equal(t, 0, n)

	require.NoError(t, repo.Delete(ctx, u.ID))
	_, err = repo.FindByID(ctx, u.ID)
	assert.ErrorIs(t, err, user.ErrNotFound)
}

func TestUserRepo_DuplicateUsername(t *testing.T) {
	repo := newUserTestDB(t)
	ctx := context.Background()

	require.NoError(t, repo.Create(ctx, &user.User{Username: "same", PasswordHash: "h"}))
	err := repo.Create(ctx, &user.User{Username: "SAME", PasswordHash: "h"})
	assert.Error(t, err, "the UNIQUE NOCASE index must reject a case-insensitive duplicate")
}

func TestUserRepo_NotFound(t *testing.T) {
	repo := newUserTestDB(t)
	ctx := context.Background()

	_, err := repo.FindByID(ctx, "missing")
	assert.ErrorIs(t, err, user.ErrNotFound)
	_, err = repo.FindByUsername(ctx, "missing")
	assert.ErrorIs(t, err, user.ErrNotFound)
	assert.ErrorIs(t, repo.Delete(ctx, "missing"), user.ErrNotFound)
}

func TestSessionRepo_Lifecycle(t *testing.T) {
	db, err := Open(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { db.Close() })
	ctx := context.Background()

	users := NewUserRepo(db)
	sessions := NewSessionRepo(db)
	u := &user.User{Username: "husari", PasswordHash: "h"}
	require.NoError(t, users.Create(ctx, u))

	s := &user.Session{TokenHash: "abc", UserID: u.ID, ExpiresAt: time.Now().Add(time.Hour)}
	require.NoError(t, sessions.Create(ctx, s))

	got, err := sessions.FindByTokenHash(ctx, "abc")
	require.NoError(t, err)
	require.NotNil(t, got)
	assert.Equal(t, u.ID, got.UserID)

	missing, err := sessions.FindByTokenHash(ctx, "nope")
	require.NoError(t, err)
	assert.Nil(t, missing)

	// Deleting the user cascades to their sessions.
	require.NoError(t, users.Delete(ctx, u.ID))
	got, err = sessions.FindByTokenHash(ctx, "abc")
	require.NoError(t, err)
	assert.Nil(t, got)
}

func TestSessionRepo_DeleteExpired(t *testing.T) {
	db, err := Open(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { db.Close() })
	ctx := context.Background()

	users := NewUserRepo(db)
	sessions := NewSessionRepo(db)
	u := &user.User{Username: "husari", PasswordHash: "h"}
	require.NoError(t, users.Create(ctx, u))

	require.NoError(t, sessions.Create(ctx, &user.Session{TokenHash: "old", UserID: u.ID, ExpiresAt: time.Now().Add(-time.Minute)}))
	require.NoError(t, sessions.Create(ctx, &user.Session{TokenHash: "new", UserID: u.ID, ExpiresAt: time.Now().Add(time.Hour)}))

	require.NoError(t, sessions.DeleteExpired(ctx))

	old, err := sessions.FindByTokenHash(ctx, "old")
	require.NoError(t, err)
	assert.Nil(t, old)
	fresh, err := sessions.FindByTokenHash(ctx, "new")
	require.NoError(t, err)
	assert.NotNil(t, fresh)

	require.NoError(t, sessions.DeleteByUser(ctx, u.ID))
	fresh, err = sessions.FindByTokenHash(ctx, "new")
	require.NoError(t, err)
	assert.Nil(t, fresh)
}

func countUsers(t *testing.T, repo *UserRepo, ctx context.Context) int {
	t.Helper()
	n, err := repo.Count(ctx)
	require.NoError(t, err)
	return n
}
