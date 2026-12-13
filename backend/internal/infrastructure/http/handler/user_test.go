package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// postJSON sends a body without the default test bearer token, for the public
// auth endpoints.
func postJSON(t *testing.T, url, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body)) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	return resp
}

type authResponse struct {
	Token string `json:"token"`
	User  struct {
		ID       string `json:"id"`
		Username string `json:"username"`
		IsAdmin  bool   `json:"is_admin"`
	} `json:"user"`
}

func registerUser(t *testing.T, base, username, password string) authResponse {
	t.Helper()
	resp := postJSON(t, base+"/api/v1/auth/register", `{"username":"`+username+`","password":"`+password+`"}`)
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var out authResponse
	mustDecode(t, resp, &out)
	require.NotEmpty(t, out.Token)
	return out
}

func TestAuth_RegisterLoginMeLogout(t *testing.T) {
	srv := newTestServer(t)

	registered := registerUser(t, srv.URL, "husari", "long enough")
	assert.True(t, registered.User.IsAdmin, "the first account is the admin")
	assert.True(t, strings.HasPrefix(registered.Token, "hube_"))

	// Registration is closed after the first user (allowPublic is false).
	resp := postJSON(t, srv.URL+"/api/v1/auth/register", `{"username":"friend","password":"long enough"}`)
	assert.Equal(t, http.StatusConflict, resp.StatusCode)
	resp.Body.Close()

	// Login returns a fresh session.
	resp = postJSON(t, srv.URL+"/api/v1/auth/login", `{"username":"husari","password":"long enough"}`)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var logged authResponse
	mustDecode(t, resp, &logged)
	assert.NotEqual(t, registered.Token, logged.Token)
	assert.Equal(t, registered.User.ID, logged.User.ID)

	// Wrong password is a 401 that does not disclose anything.
	resp = postJSON(t, srv.URL+"/api/v1/auth/login", `{"username":"husari","password":"wrong password"}`)
	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	resp.Body.Close()

	// me resolves the session.
	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/auth/me", nil) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+logged.Token)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var me map[string]any
	mustDecode(t, resp, &me)
	assert.Equal(t, "husari", me["username"])

	// Logout revokes the session.
	req, err = http.NewRequest(http.MethodPost, srv.URL+"/api/v1/auth/logout", nil) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+logged.Token)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	resp.Body.Close()

	req, err = http.NewRequest(http.MethodGet, srv.URL+"/api/v1/auth/me", nil) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+logged.Token)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	resp.Body.Close()
}

func TestAuth_LegacyTokenIsAdmin(t *testing.T) {
	srv := newTestServer(t)

	resp := mustGet(t, srv.URL+"/api/v1/auth/me")
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var me map[string]any
	mustDecode(t, resp, &me)
	assert.Equal(t, true, me["is_admin"])
	assert.Equal(t, true, me["legacy"])
}

func TestUsers_AdminOnlyAndCRUD(t *testing.T) {
	srv := newTestServer(t)
	admin := registerUser(t, srv.URL, "husari", "long enough")

	// The legacy token is an admin too.
	resp := mustGet(t, srv.URL+"/api/v1/users")
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var users []map[string]any
	mustDecode(t, resp, &users)
	require.Len(t, users, 1)
	assert.NotContains(t, users[0], "password_hash", "hashes must never be serialized")

	// An admin creates a member.
	resp = mustPost(t, srv.URL+"/api/v1/users", `{"username":"friend","password":"long enough","is_admin":false}`)
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var member map[string]any
	mustDecode(t, resp, &member)
	memberID := member["id"].(string)

	// The member logs in but cannot list users.
	resp = postJSON(t, srv.URL+"/api/v1/auth/login", `{"username":"friend","password":"long enough"}`)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var memberLogin authResponse
	mustDecode(t, resp, &memberLogin)

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/users", nil) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+memberLogin.Token)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
	resp.Body.Close()

	// The last admin cannot be demoted.
	adminID := admin.User.ID
	req, err = http.NewRequest(http.MethodPut, srv.URL+"/api/v1/users/"+adminID, strings.NewReader(`{"is_admin":false}`)) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+admin.Token)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	assert.Equal(t, http.StatusConflict, resp.StatusCode)
	resp.Body.Close()

	// Deleting the member works.
	req, err = http.NewRequest(http.MethodDelete, srv.URL+"/api/v1/users/"+memberID, nil) //nolint:noctx
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+admin.Token)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	resp.Body.Close()
}

func TestAuth_Status(t *testing.T) {
	srv := newTestServer(t)

	// Empty instance: the login screen may offer "create the first account".
	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/auth/status", nil) //nolint:noctx
	require.NoError(t, err)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var status map[string]bool
	mustDecode(t, resp, &status)
	assert.False(t, status["has_users"])
	assert.True(t, status["registration_open"])

	// After the first account registration is closed (allowPublic is false).
	registerUser(t, srv.URL, "husari", "long enough")
	req, err = http.NewRequest(http.MethodGet, srv.URL+"/api/v1/auth/status", nil) //nolint:noctx
	require.NoError(t, err)
	resp, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	mustDecode(t, resp, &status)
	assert.True(t, status["has_users"])
	assert.False(t, status["registration_open"])
}

func TestAuth_RegisterValidation(t *testing.T) {
	srv := newTestServer(t)

	resp := postJSON(t, srv.URL+"/api/v1/auth/register", `{"username":"x","password":"short"}`)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()

	resp = postJSON(t, srv.URL+"/api/v1/auth/register", `not json`)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()
}

// ensure json is used (authResponse decoding helpers rely on mustDecode).
var _ = json.Marshal
