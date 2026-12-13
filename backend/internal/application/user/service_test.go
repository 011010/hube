package user

import (
	"context"
	"sort"
	"testing"
	"time"

	domain "github.com/husari/hube/internal/domain/user"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeUserRepo is an in-memory domain.Repository, so this test stays inside
// the application layer (the architecture test forbids importing sqlite).
type fakeUserRepo struct{ users map[string]*domain.User }

func newFakeUserRepo() *fakeUserRepo { return &fakeUserRepo{users: map[string]*domain.User{}} }

func (r *fakeUserRepo) FindAll(_ context.Context) ([]domain.User, error) {
	out := make([]domain.User, 0, len(r.users))
	for _, u := range r.users {
		out = append(out, *u)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Username < out[j].Username })
	return out, nil
}

func (r *fakeUserRepo) FindByID(_ context.Context, id string) (*domain.User, error) {
	u, ok := r.users[id]
	if !ok {
		return nil, domain.ErrNotFound
	}
	cp := *u
	return &cp, nil
}

func (r *fakeUserRepo) FindByUsername(_ context.Context, username string) (*domain.User, error) {
	for _, u := range r.users {
		if equalFold(u.Username, username) {
			cp := *u
			return &cp, nil
		}
	}
	return nil, domain.ErrNotFound
}

func (r *fakeUserRepo) Count(context.Context) (int, error) { return len(r.users), nil }

func (r *fakeUserRepo) CountAdmins(context.Context) (int, error) {
	n := 0
	for _, u := range r.users {
		if u.IsAdmin {
			n++
		}
	}
	return n, nil
}

func (r *fakeUserRepo) Create(_ context.Context, u *domain.User) error {
	if u.ID == "" {
		u.ID = "user-" + u.Username
	}
	for _, other := range r.users {
		if equalFold(other.Username, u.Username) {
			return assert.AnError // UNIQUE constraint
		}
	}
	cp := *u
	r.users[u.ID] = &cp
	return nil
}

func (r *fakeUserRepo) Update(_ context.Context, u *domain.User) error {
	if _, ok := r.users[u.ID]; !ok {
		return domain.ErrNotFound
	}
	cp := *u
	r.users[u.ID] = &cp
	return nil
}

func (r *fakeUserRepo) DeleteOwnedData(_ context.Context, _ string) error { return nil }

func (r *fakeUserRepo) Delete(_ context.Context, id string) error {
	if _, ok := r.users[id]; !ok {
		return domain.ErrNotFound
	}
	delete(r.users, id)
	return nil
}

type fakeSessionRepo struct{ sessions map[string]*domain.Session }

func newFakeSessionRepo() *fakeSessionRepo {
	return &fakeSessionRepo{sessions: map[string]*domain.Session{}}
}

func (r *fakeSessionRepo) Create(_ context.Context, s *domain.Session) error {
	cp := *s
	r.sessions[s.TokenHash] = &cp
	return nil
}

func (r *fakeSessionRepo) FindByTokenHash(_ context.Context, hash string) (*domain.Session, error) {
	s, ok := r.sessions[hash]
	if !ok {
		return nil, nil
	}
	cp := *s
	return &cp, nil
}

func (r *fakeSessionRepo) Delete(_ context.Context, hash string) error {
	delete(r.sessions, hash)
	return nil
}

func (r *fakeSessionRepo) DeleteByUser(_ context.Context, userID string) error {
	for hash, s := range r.sessions {
		if s.UserID == userID {
			delete(r.sessions, hash)
		}
	}
	return nil
}

func (r *fakeSessionRepo) DeleteExpired(ctx context.Context) error {
	now := time.Now()
	for hash, s := range r.sessions {
		if s.Expired(now) {
			delete(r.sessions, hash)
		}
	}
	return nil
}

func equalFold(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range len(a) {
		ca, cb := a[i], b[i]
		if 'A' <= ca && ca <= 'Z' {
			ca += 'a' - 'A'
		}
		if 'A' <= cb && cb <= 'Z' {
			cb += 'a' - 'A'
		}
		if ca != cb {
			return false
		}
	}
	return true
}

func newTestService(t *testing.T) *Service {
	t.Helper()
	return NewService(newFakeUserRepo(), newFakeSessionRepo(), false)
}

func TestRegister_FirstUserIsAdmin(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	res, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)
	assert.True(t, res.User.IsAdmin)
	assert.True(t, domain.IsSessionToken(res.Token))

	// The session authenticates back to the same user.
	got, err := svc.Authenticate(ctx, res.Token)
	require.NoError(t, err)
	assert.Equal(t, res.User.ID, got.ID)
}

func TestRegister_ClosedAfterFirstUser(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	_, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)

	_, err = svc.Register(ctx, "friend", "long enough")
	assert.ErrorIs(t, err, ErrRegistrationClosed)
}

func TestRegister_OpenWhenAllowed(t *testing.T) {
	svc := NewService(newFakeUserRepo(), newFakeSessionRepo(), true)
	ctx := context.Background()

	first, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)
	second, err := svc.Register(ctx, "friend", "long enough")
	require.NoError(t, err)

	assert.True(t, first.User.IsAdmin)
	assert.False(t, second.User.IsAdmin)
}

func TestRegister_RejectsDuplicateAndBadInput(t *testing.T) {
	svc := NewService(newFakeUserRepo(), newFakeSessionRepo(), true)
	ctx := context.Background()

	_, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)

	_, err = svc.Register(ctx, "husari", "long enough")
	assert.ErrorIs(t, err, domain.ErrUsernameTaken)

	_, err = svc.Register(ctx, "", "long enough")
	assert.Error(t, err)
	_, err = svc.Register(ctx, "other", "short")
	assert.Error(t, err)
}

func TestLogin(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	_, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)

	res, err := svc.Login(ctx, "husari", "long enough")
	require.NoError(t, err)
	assert.NotEmpty(t, res.Token)

	_, err = svc.Login(ctx, "husari", "wrong password")
	assert.ErrorIs(t, err, domain.ErrInvalidCredentials)

	_, err = svc.Login(ctx, "nobody", "long enough")
	assert.ErrorIs(t, err, domain.ErrInvalidCredentials, "unknown user and wrong password must be indistinguishable")
}

func TestLogout_RevokesSession(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	res, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)

	require.NoError(t, svc.Logout(ctx, res.Token))
	_, err = svc.Authenticate(ctx, res.Token)
	assert.ErrorIs(t, err, ErrUnauthorized)
}

func TestAuthenticate_ExpiredSession(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	res, err := svc.Register(ctx, "husari", "long enough")
	require.NoError(t, err)

	svc.now = func() time.Time { return time.Now().Add(SessionTTL + time.Hour) }
	_, err = svc.Authenticate(ctx, res.Token)
	assert.ErrorIs(t, err, ErrUnauthorized)

	// The expired row was cleaned up, and the clock reset proves it is gone.
	svc.now = time.Now
	_, err = svc.Authenticate(ctx, res.Token)
	assert.ErrorIs(t, err, ErrUnauthorized)
}

func TestAuthenticate_UnknownToken(t *testing.T) {
	svc := newTestService(t)
	_, err := svc.Authenticate(context.Background(), "hube_deadbeef")
	assert.ErrorIs(t, err, ErrUnauthorized)
}

func TestAdminGuards(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	admin, err := svc.Register(ctx, "admin", "long enough")
	require.NoError(t, err)
	member, err := svc.CreateAsAdmin(ctx, "member", "long enough", false)
	require.NoError(t, err)

	// Only one admin exists: it cannot be demoted or deleted by anyone.
	_, err = svc.UpdateAsAdmin(ctx, admin.User.ID, false, "")
	assert.ErrorIs(t, err, ErrLastAdmin)
	assert.ErrorIs(t, svc.DeleteAsAdmin(ctx, admin.User.ID, member.ID), ErrLastAdmin)
	// Self-deletion is always refused, even for the last admin.
	assert.Error(t, svc.DeleteAsAdmin(ctx, admin.User.ID, admin.User.ID))

	// Promote the member, then the first admin can step down.
	_, err = svc.UpdateAsAdmin(ctx, member.ID, true, "")
	require.NoError(t, err)
	_, err = svc.UpdateAsAdmin(ctx, admin.User.ID, false, "")
	require.NoError(t, err)

	// Deleting as the remaining admin works and cascades sessions.
	assert.NoError(t, svc.DeleteAsAdmin(ctx, admin.User.ID, member.ID))
	users, err := svc.List(ctx)
	require.NoError(t, err)
	assert.Len(t, users, 1)
}
