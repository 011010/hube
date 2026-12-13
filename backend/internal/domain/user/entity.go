package user

import (
	"errors"
	"strings"
	"time"
)

// ValidationError reports the first field that makes a user unusable.
type ValidationError struct {
	Field   string
	Message string
}

func (e *ValidationError) Error() string { return e.Field + ": " + e.Message }

const (
	MinPasswordLength = 8
	MaxPasswordLength = 256
	MaxUsernameLength = 64
)

// User is an account. PasswordHash is never serialized to clients.
type User struct {
	ID           string    `db:"id"            json:"id"`
	Username     string    `db:"username"      json:"username"`
	PasswordHash string    `db:"password_hash" json:"-"`
	IsAdmin      bool      `db:"is_admin"      json:"is_admin"`
	CreatedAt    time.Time `db:"created_at"    json:"created_at"`
	UpdatedAt    time.Time `db:"updated_at"    json:"updated_at"`
}

// Session links an opaque bearer token (stored hashed) to a user.
type Session struct {
	TokenHash string    `db:"token_hash"`
	UserID    string    `db:"user_id"`
	CreatedAt time.Time `db:"created_at"`
	ExpiresAt time.Time `db:"expires_at"`
}

func (s Session) Expired(now time.Time) bool { return !now.Before(s.ExpiresAt) }

// Normalize trims the username so Validate compares against clean values.
func (u *User) Normalize() {
	u.Username = strings.TrimSpace(u.Username)
}

// ValidateUsername checks the identifier alone; password rules live in
// ValidatePassword because registration receives them separately.
func ValidateUsername(username string) error {
	switch {
	case strings.TrimSpace(username) == "":
		return &ValidationError{Field: "username", Message: "username is required"}
	case len(username) > MaxUsernameLength:
		return &ValidationError{Field: "username", Message: "username is too long"}
	case strings.ContainsAny(username, " \t\r\n/\\"):
		return &ValidationError{Field: "username", Message: "username must not contain whitespace or slashes"}
	}
	return nil
}

func ValidatePassword(password string) error {
	switch {
	case len(password) < MinPasswordLength:
		return &ValidationError{Field: "password", Message: "password must be at least 8 characters"}
	case len(password) > MaxPasswordLength:
		return &ValidationError{Field: "password", Message: "password is too long"}
	}
	return nil
}

// ErrNotFound is returned by repositories when a row does not exist or is not
// owned by the caller.
var ErrNotFound = errors.New("user not found")
