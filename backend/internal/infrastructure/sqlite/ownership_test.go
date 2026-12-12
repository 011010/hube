package sqlite

import (
	"context"
	"testing"

	"github.com/husari/hube/internal/domain/identity"
	"github.com/husari/hube/internal/domain/user"
	"github.com/jmoiron/sqlx"
	"github.com/stretchr/testify/require"
)

// twoUsers opens an in-memory database with two accounts and returns it,
// together with a context per user and their ids. user_id is a foreign key,
// so owned rows need real users.
func twoUsers(t *testing.T) (db *sqlx.DB, ctxA, ctxB context.Context, idA, idB string) {
	t.Helper()
	db, err := Open(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { db.Close() })

	users := NewUserRepo(db)
	a := &user.User{Username: "alice", PasswordHash: "h"}
	b := &user.User{Username: "bob", PasswordHash: "h"}
	require.NoError(t, users.Create(context.Background(), a))
	require.NoError(t, users.Create(context.Background(), b))

	ctxA = identity.WithUser(context.Background(), identity.User{ID: a.ID})
	ctxB = identity.WithUser(context.Background(), identity.User{ID: b.ID})
	return db, ctxA, ctxB, a.ID, b.ID
}
