package user

import (
	"context"
	"errors"
	"time"

	domain "github.com/husari/hube/internal/domain/user"
)

// SessionTTL is how long a login stays valid.
const SessionTTL = 30 * 24 * time.Hour

var (
	ErrRegistrationClosed = errors.New("registration is closed")
	ErrUnauthorized       = errors.New("unauthorized")
	ErrLastAdmin          = errors.New("cannot remove the last admin")
)

type Service struct {
	users       domain.Repository
	sessions    domain.SessionRepository
	hasher      *domain.PasswordHasher
	allowPublic bool
	now         func() time.Time
}

func NewService(users domain.Repository, sessions domain.SessionRepository, allowPublicRegistration bool) *Service {
	return &Service{
		users:       users,
		sessions:    sessions,
		hasher:      domain.NewPasswordHasher(),
		allowPublic: allowPublicRegistration,
		now:         time.Now,
	}
}

// LoginResult is what a successful register/login returns: the plain session
// token (shown once) and the account.
type LoginResult struct {
	Token string      `json:"token"`
	User  domain.User `json:"user"`
}

// Register creates an account and a session. The very first account is
// always the admin; later accounts are members and only allowed while
// public registration is open (or when an admin creates them).
func (s *Service) Register(ctx context.Context, username, password string) (*LoginResult, error) {
	if err := domain.ValidateUsername(username); err != nil {
		return nil, err
	}
	if err := domain.ValidatePassword(password); err != nil {
		return nil, err
	}

	count, err := s.users.Count(ctx)
	if err != nil {
		return nil, err
	}
	if count > 0 && !s.allowPublic {
		return nil, ErrRegistrationClosed
	}
	if _, err := s.users.FindByUsername(ctx, username); err == nil {
		return nil, domain.ErrUsernameTaken
	} else if !errors.Is(err, domain.ErrNotFound) {
		return nil, err
	}

	hash, err := s.hasher.Hash(password)
	if err != nil {
		return nil, err
	}
	u := &domain.User{Username: username, PasswordHash: hash, IsAdmin: count == 0}
	if err := s.users.Create(ctx, u); err != nil {
		return nil, err
	}
	return s.issueSession(ctx, u)
}

// Login verifies the password and issues a session. It returns the same error
// whether the username is unknown or the password is wrong, so it does not
// disclose which accounts exist.
func (s *Service) Login(ctx context.Context, username, password string) (*LoginResult, error) {
	u, err := s.users.FindByUsername(ctx, username)
	if errors.Is(err, domain.ErrNotFound) {
		return nil, domain.ErrInvalidCredentials
	}
	if err != nil {
		return nil, err
	}
	if !s.hasher.Verify(password, u.PasswordHash) {
		return nil, domain.ErrInvalidCredentials
	}
	return s.issueSession(ctx, u)
}

// Authenticate resolves a bearer session token to its user, rejecting
// expired sessions (and deleting them).
func (s *Service) Authenticate(ctx context.Context, token string) (*domain.User, error) {
	hash := domain.HashSessionToken(token)
	session, err := s.sessions.FindByTokenHash(ctx, hash)
	if err != nil {
		return nil, err
	}
	if session == nil {
		return nil, ErrUnauthorized
	}
	if session.Expired(s.now()) {
		_ = s.sessions.Delete(ctx, hash)
		return nil, ErrUnauthorized
	}
	u, err := s.users.FindByID(ctx, session.UserID)
	if errors.Is(err, domain.ErrNotFound) {
		return nil, ErrUnauthorized
	}
	return u, err
}

func (s *Service) Logout(ctx context.Context, token string) error {
	return s.sessions.Delete(ctx, domain.HashSessionToken(token))
}

func (s *Service) List(ctx context.Context) ([]domain.User, error) {
	return s.users.FindAll(ctx)
}

// CreateAsAdmin lets an admin add an account regardless of the registration
// setting.
func (s *Service) CreateAsAdmin(ctx context.Context, username, password string, isAdmin bool) (*domain.User, error) {
	if err := domain.ValidateUsername(username); err != nil {
		return nil, err
	}
	if err := domain.ValidatePassword(password); err != nil {
		return nil, err
	}
	if _, err := s.users.FindByUsername(ctx, username); err == nil {
		return nil, domain.ErrUsernameTaken
	} else if !errors.Is(err, domain.ErrNotFound) {
		return nil, err
	}
	hash, err := s.hasher.Hash(password)
	if err != nil {
		return nil, err
	}
	u := &domain.User{Username: username, PasswordHash: hash, IsAdmin: isAdmin}
	if err := s.users.Create(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

// UpdateAsAdmin changes the admin flag and optionally resets the password.
// Demoting the last admin is rejected so the instance can never lock everyone
// out of administration.
func (s *Service) UpdateAsAdmin(ctx context.Context, id string, isAdmin bool, password string) (*domain.User, error) {
	u, err := s.users.FindByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if u.IsAdmin && !isAdmin {
		admins, err := s.users.CountAdmins(ctx)
		if err != nil {
			return nil, err
		}
		if admins <= 1 {
			return nil, ErrLastAdmin
		}
	}
	u.IsAdmin = isAdmin
	if password != "" {
		if err := domain.ValidatePassword(password); err != nil {
			return nil, err
		}
		hash, err := s.hasher.Hash(password)
		if err != nil {
			return nil, err
		}
		u.PasswordHash = hash
	}
	if err := s.users.Update(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

// DeleteAsAdmin removes an account and all its sessions. Deleting yourself or
// the last admin is rejected.
func (s *Service) DeleteAsAdmin(ctx context.Context, id, callerID string) error {
	if id == callerID {
		return errors.New("cannot delete your own account")
	}
	u, err := s.users.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if u.IsAdmin {
		admins, err := s.users.CountAdmins(ctx)
		if err != nil {
			return err
		}
		if admins <= 1 {
			return ErrLastAdmin
		}
	}
	if err := s.users.DeleteOwnedData(ctx, id); err != nil {
		return err
	}
	return s.users.Delete(ctx, id)
}

// Status tells the login screen what to offer: creating the first account is
// only possible on an empty instance, and further registration only when the
// operator opened it.
type Status struct {
	HasUsers         bool `json:"has_users"`
	RegistrationOpen bool `json:"registration_open"`
}

func (s *Service) Status(ctx context.Context) (Status, error) {
	count, err := s.users.Count(ctx)
	if err != nil {
		return Status{}, err
	}
	return Status{HasUsers: count > 0, RegistrationOpen: count == 0 || s.allowPublic}, nil
}

func (s *Service) issueSession(ctx context.Context, u *domain.User) (*LoginResult, error) {
	token, hash, err := domain.NewSessionToken()
	if err != nil {
		return nil, err
	}
	session := &domain.Session{
		TokenHash: hash,
		UserID:    u.ID,
		CreatedAt: s.now(),
		ExpiresAt: s.now().Add(SessionTTL),
	}
	if err := s.sessions.Create(ctx, session); err != nil {
		return nil, err
	}
	return &LoginResult{Token: token, User: *u}, nil
}
