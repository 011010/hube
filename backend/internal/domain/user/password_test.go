package user

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPasswordHasher_RoundTrip(t *testing.T) {
	h := NewPasswordHasher()

	hash, err := h.Hash("correct horse battery staple")
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(hash, "pbkdf2_sha256$"), "hash should carry its algorithm prefix")
	assert.NotContains(t, hash, "correct horse", "hash must not embed the password")

	assert.True(t, h.Verify("correct horse battery staple", hash))
	assert.False(t, h.Verify("wrong password", hash))
}

func TestPasswordHasher_SaltedHashesDiffer(t *testing.T) {
	h := NewPasswordHasher()

	a, err := h.Hash("same password")
	require.NoError(t, err)
	b, err := h.Hash("same password")
	require.NoError(t, err)

	assert.NotEqual(t, a, b, "a shared salt would make equal passwords hash identically")
	assert.True(t, h.Verify("same password", a))
	assert.True(t, h.Verify("same password", b))
}

func TestPasswordHasher_RejectsMalformedHash(t *testing.T) {
	h := NewPasswordHasher()

	for _, encoded := range []string{
		"",
		"plain-text",
		"pbkdf2_sha256$notanumber$c2FsdA$aGFzaA",
		"pbkdf2_sha256$600000$!!!$aGFzaA",
		"bcrypt$600000$c2FsdA$aGFzaA",
	} {
		assert.False(t, h.Verify("password", encoded), "encoded hash %q must not verify", encoded)
	}
}

func TestSessionToken(t *testing.T) {
	token, hash, err := NewSessionToken()
	require.NoError(t, err)

	assert.True(t, strings.HasPrefix(token, "hube_"))
	assert.True(t, IsSessionToken(token))
	assert.NotEqual(t, token, hash, "the stored hash must differ from the credential")
	assert.Equal(t, hash, HashSessionToken(token))
	assert.False(t, IsSessionToken("legacy-static-token"))

	other, _, err := NewSessionToken()
	require.NoError(t, err)
	assert.NotEqual(t, token, other, "session tokens must be unique")
}

func TestSession_Expired(t *testing.T) {
	now := time.Now()
	assert.False(t, Session{ExpiresAt: now.Add(time.Minute)}.Expired(now))
	assert.True(t, Session{ExpiresAt: now.Add(-time.Minute)}.Expired(now))
	assert.True(t, Session{ExpiresAt: now}.Expired(now), "expiry is inclusive")
}

func TestValidateUsername(t *testing.T) {
	assert.NoError(t, ValidateUsername("husari"))
	assert.Error(t, ValidateUsername(""))
	assert.Error(t, ValidateUsername("has space"))
	assert.Error(t, ValidateUsername("slash/name"))
	assert.Error(t, ValidateUsername(strings.Repeat("a", MaxUsernameLength+1)))
}

func TestValidatePassword(t *testing.T) {
	assert.NoError(t, ValidatePassword("long enough"))
	assert.Error(t, ValidatePassword("short"))
	assert.Error(t, ValidatePassword(strings.Repeat("a", MaxPasswordLength+1)))
}
