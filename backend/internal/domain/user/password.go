package user

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

const (
	// hashAlgorithm prefixes every stored password hash so the format can
	// evolve without ambiguity.
	hashAlgorithm = "pbkdf2_sha256"
	// defaultIterations follows the OWASP recommendation floor for
	// PBKDF2-HMAC-SHA256. Stored hashes carry their own count, so raising
	// this only affects new hashes.
	defaultIterations = 600_000
	saltLength        = 16
	keyLength         = 32
)

// PasswordHasher derives and verifies password digests. It is a domain port:
// the algorithm lives here because the user entity owns the password rules,
// while crypto/rand and pbkdf2 are standard library, not infrastructure.
type PasswordHasher struct {
	iterations int
}

func NewPasswordHasher() *PasswordHasher {
	return &PasswordHasher{iterations: defaultIterations}
}

// Hash returns "pbkdf2_sha256$<iterations>$<salt-b64>$<hash-b64>".
func (h *PasswordHasher) Hash(password string) (string, error) {
	salt := make([]byte, saltLength)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}
	iter := h.iterations
	if iter <= 0 {
		iter = defaultIterations
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, iter, keyLength)
	if err != nil {
		return "", fmt.Errorf("derive password hash: %w", err)
	}
	return fmt.Sprintf("%s$%d$%s$%s", hashAlgorithm, iter,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key)), nil
}

// Verify compares password against an encoded hash in constant time. A
// malformed hash is a mismatch, never an error the caller could mistake for
// success.
func (h *PasswordHasher) Verify(password, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 4 || parts[0] != hashAlgorithm {
		return false
	}
	iter, err := strconv.Atoi(parts[1])
	if err != nil || iter <= 0 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[2])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[3])
	if err != nil || len(want) == 0 {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, iter, len(want))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(got, want) == 1
}

// NewSessionToken returns a fresh opaque token and the SHA-256 hash stored in
// the sessions table. The plain token is only ever returned to the client.
func NewSessionToken() (token, tokenHash string, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", fmt.Errorf("generate session token: %w", err)
	}
	token = "hube_" + hex.EncodeToString(raw)
	return token, HashSessionToken(token), nil
}

// HashSessionToken is the one-way transform applied to a bearer token before
// it is looked up, so the database never holds a usable credential.
func HashSessionToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// IsSessionToken reports whether a bearer credential is a hube session token
// rather than the legacy static API token.
func IsSessionToken(token string) bool {
	return strings.HasPrefix(token, "hube_")
}

var (
	ErrInvalidCredentials = errors.New("invalid username or password")
	ErrUsernameTaken      = errors.New("username already taken")
	ErrSessionExpired     = errors.New("session expired")
)
