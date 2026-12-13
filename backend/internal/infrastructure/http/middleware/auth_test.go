package middleware

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
)

// okHandler reports that the request reached the protected handler.
func okHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
}

// fakeSessions resolves exactly one known token, expiring after the map lookup.
func fakeSessions(known map[string]Identity) SessionResolver {
	return func(_ context.Context, token string) (string, bool, bool) {
		id, ok := known[token]
		return id.UserID, id.IsAdmin, ok
	}
}

func TestAuth(t *testing.T) {
	const legacy = "secret-token"
	sessions := fakeSessions(map[string]Identity{
		"hube_session": {UserID: "user-1", IsAdmin: false},
	})
	handler := Auth(legacy, "", sessions)(okHandler())

	tests := []struct {
		name       string
		method     string
		path       string
		authHeader string
		wantStatus int
	}{
		{"no authorization header", http.MethodGet, "/api/v1/tasks", "", http.StatusUnauthorized},
		{"wrong token", http.MethodGet, "/api/v1/tasks", "Bearer wrong-token", http.StatusUnauthorized},
		{"missing bearer scheme", http.MethodGet, "/api/v1/tasks", legacy, http.StatusUnauthorized},
		{"legacy token", http.MethodGet, "/api/v1/tasks", "Bearer " + legacy, http.StatusOK},
		{"session token", http.MethodGet, "/api/v1/tasks", "Bearer hube_session", http.StatusOK},
		{"unknown session token", http.MethodGet, "/api/v1/tasks", "Bearer hube_unknown", http.StatusUnauthorized},
		{"health endpoint is open", http.MethodGet, "/health", "", http.StatusOK},
		{"register is public", http.MethodPost, "/api/v1/auth/register", "", http.StatusOK},
		{"login is public", http.MethodPost, "/api/v1/auth/login", "", http.StatusOK},
		{"status is public", http.MethodGet, "/api/v1/auth/status", "", http.StatusOK},
		{"logout still requires a token", http.MethodPost, "/api/v1/auth/logout", "", http.StatusUnauthorized},
		{"options preflight is open", http.MethodOptions, "/api/v1/tasks", "", http.StatusOK},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, nil)
			if tt.authHeader != "" {
				req.Header.Set("Authorization", tt.authHeader)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			assert.Equal(t, tt.wantStatus, rec.Code)
		})
	}
}

func TestAuth_AttachesIdentity(t *testing.T) {
	sessions := fakeSessions(map[string]Identity{
		"hube_member": {UserID: "user-1", IsAdmin: false},
		"hube_admin":  {UserID: "user-2", IsAdmin: true},
	})
	var got *Identity
	handler := Auth("legacy", "", sessions)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got = FromContext(r.Context())
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/tasks", nil)
	req.Header.Set("Authorization", "Bearer hube_member")
	handler.ServeHTTP(httptest.NewRecorder(), req)
	assert.Equal(t, &Identity{UserID: "user-1", IsAdmin: false, Token: "hube_member"}, got)

	req = httptest.NewRequest(http.MethodGet, "/api/v1/tasks", nil)
	req.Header.Set("Authorization", "Bearer hube_admin")
	handler.ServeHTTP(httptest.NewRecorder(), req)
	assert.True(t, got.IsAdmin)

	req = httptest.NewRequest(http.MethodGet, "/api/v1/tasks", nil)
	req.Header.Set("Authorization", "Bearer legacy")
	handler.ServeHTTP(httptest.NewRecorder(), req)
	assert.True(t, got.Legacy)
	assert.True(t, got.IsAdmin)
	assert.Equal(t, LegacyUserID, got.UserID)
}

func TestAuth_UnauthorizedBody(t *testing.T) {
	handler := Auth("secret-token", "", nil)(okHandler())

	req := httptest.NewRequest(http.MethodGet, "/api/v1/tasks", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, "application/json", rec.Header().Get("Content-Type"))
	var body map[string]string
	assert.NoError(t, json.NewDecoder(rec.Body).Decode(&body))
	assert.Equal(t, "unauthorized", body["error"])
}

