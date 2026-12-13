// Package middleware provides HTTP middleware for the hube API.
package middleware

import (
	"context"
	"crypto/subtle"
	"net/http"
	"strings"

	domainidentity "github.com/husari/hube/internal/domain/identity"
)

const bearerPrefix = "Bearer "

// LegacyUserID is the synthetic identity of a request authenticated with the
// legacy HUBE_API_TOKEN when no admin account exists yet. Normally the token
// stands for the bootstrap admin instead (see Auth).
const LegacyUserID = "legacy-token-admin"

type identityKey struct{}

// Identity is the authenticated caller of a request.
type Identity struct {
	UserID  string
	IsAdmin bool
	Legacy  bool
	// Token is the raw bearer credential, kept so logout can revoke exactly
	// the session that authenticated the request.
	Token string
}

// SessionResolver turns an opaque session token into a user id. The bool is
// false when the token is unknown or expired.
type SessionResolver func(ctx context.Context, token string) (userID string, isAdmin bool, ok bool)

// FromContext returns the identity attached by Auth, or nil on an open route.
func FromContext(ctx context.Context) *Identity {
	id, _ := ctx.Value(identityKey{}).(*Identity)
	return id
}

// publicPaths are reachable without a credential: the health check and the
// two auth endpoints that hand out the first session.
var publicPaths = map[string]bool{
	"/health":               true,
	"/api/v1/auth/status":    true,
	"/api/v1/auth/register":  true,
	"/api/v1/auth/login":     true,
}

// Auth returns middleware that requires an "Authorization: Bearer <token>"
// header on every request. Requests to publicPaths and CORS preflight
// (OPTIONS) requests pass through without authentication.
//
// A token is accepted when it is a live session (resolved through sessions)
// or when it matches the legacy static token in constant time. The legacy
// token acts as an admin: legacyUserID is the bootstrap admin it stands for
// (falling back to LegacyUserID when no account exists yet), which keeps the
// CLI and single-token deployments seeing the same data as before accounts.
func Auth(legacyToken, legacyUserID string, sessions SessionResolver) func(http.Handler) http.Handler {
	if legacyUserID == "" {
		legacyUserID = LegacyUserID
	}
	expected := []byte(legacyToken)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if publicPaths[r.URL.Path] || r.Method == http.MethodOptions {
				next.ServeHTTP(w, r)
				return
			}
			header := r.Header.Get("Authorization")
			got := strings.TrimPrefix(header, bearerPrefix)
			if !strings.HasPrefix(header, bearerPrefix) || got == "" {
				unauthorized(w)
				return
			}

			var identity *Identity
			if sessions != nil {
				if userID, isAdmin, ok := sessions(r.Context(), got); ok {
					identity = &Identity{UserID: userID, IsAdmin: isAdmin, Token: got}
				}
			}
			if identity == nil && legacyToken != "" && subtle.ConstantTimeCompare([]byte(got), expected) == 1 {
				identity = &Identity{UserID: legacyUserID, IsAdmin: true, Legacy: true, Token: got}
			}
			if identity == nil {
				unauthorized(w)
				return
			}
			// Repositories read the owner from this context value.
			ctx := domainidentity.WithUser(r.Context(), domainidentity.User{
				ID: identity.UserID, IsAdmin: identity.IsAdmin, Legacy: identity.Legacy,
			})
			next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, identityKey{}, identity)))
		})
	}
}

func unauthorized(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusUnauthorized)
	_, _ = w.Write([]byte(`{"error":"unauthorized"}`))
}
