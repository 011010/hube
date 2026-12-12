package middleware

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/husari/hube/internal/infrastructure/sqlite"
	"github.com/jmoiron/sqlx"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newIdempotencyTestDB opens an in-memory SQLite database with every
// migration applied. The middleware package may import sqlite from a test
// because sqlite does not import middleware: there is no cycle.
func newIdempotencyTestDB(t *testing.T) *sqlx.DB {
	t.Helper()
	db, err := sqlite.Open(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

// countingHandler counts executions and writes a fixed JSON response, so a
// test can tell an executed request from a replayed one.
type countingHandler struct {
	count  int
	status int
	body   string
}

func (h *countingHandler) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	h.count++
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(h.status)
	_, _ = io.WriteString(w, h.body)
}

func doIdempotentRequest(t *testing.T, h http.Handler, method, path, key string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, nil)
	if key != "" {
		req.Header.Set(IdempotencyKeyHeader, key)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestIdempotency_ReplaysStoredResponse(t *testing.T) {
	db := newIdempotencyTestDB(t)
	h := &countingHandler{status: http.StatusCreated, body: `{"id":"n1"}`}
	handler := Idempotency(db)(h)

	first := doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "k1")
	assert.Equal(t, http.StatusCreated, first.Code)
	assert.JSONEq(t, `{"id":"n1"}`, first.Body.String())
	assert.Equal(t, 1, h.count)

	replay := doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "k1")
	assert.Equal(t, http.StatusCreated, replay.Code)
	assert.JSONEq(t, `{"id":"n1"}`, replay.Body.String())
	assert.Equal(t, 1, h.count, "the handler must not run twice for the same key")
	assert.Equal(t, "true", replay.Header().Get("Idempotent-Replayed"))
}

func TestIdempotency_SameKeyDifferentPath(t *testing.T) {
	db := newIdempotencyTestDB(t)
	h := &countingHandler{status: http.StatusCreated, body: `{"id":"n1"}`}
	handler := Idempotency(db)(h)

	first := doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "k1")
	require.Equal(t, http.StatusCreated, first.Code)

	reused := doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/tasks", "k1")
	assert.Equal(t, http.StatusUnprocessableEntity, reused.Code)
	assert.JSONEq(t, `{"error":"idempotency key reused with a different request"}`, reused.Body.String())
	assert.Equal(t, 1, h.count)
}

func TestIdempotency_NoHeaderPassesThrough(t *testing.T) {
	db := newIdempotencyTestDB(t)
	h := &countingHandler{status: http.StatusCreated, body: `{"id":"n1"}`}
	handler := Idempotency(db)(h)

	doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "")
	doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "")

	assert.Equal(t, 2, h.count)
	var rows int
	require.NoError(t, db.Get(&rows, `SELECT COUNT(*) FROM idempotency_keys`))
	assert.Zero(t, rows)
}

func TestIdempotency_InFlightReservation(t *testing.T) {
	db := newIdempotencyTestDB(t)
	h := &countingHandler{status: http.StatusCreated, body: `{"id":"n1"}`}
	handler := Idempotency(db)(h)

	_, err := db.Exec(`INSERT INTO idempotency_keys (key, method, path, status) VALUES (?, ?, ?, 0)`,
		"k1", http.MethodPost, "/api/v1/notes")
	require.NoError(t, err)

	rec := doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "k1")
	assert.Equal(t, http.StatusConflict, rec.Code)
	assert.JSONEq(t, `{"error":"in progress"}`, rec.Body.String())
	assert.Zero(t, h.count, "a reserved key must not execute the handler")
}

func TestIdempotency_PanicClearsReservation(t *testing.T) {
	db := newIdempotencyTestDB(t)
	handler := recoverer(Idempotency(db)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	})))

	rec := doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/notes", "k1")
	assert.Equal(t, http.StatusInternalServerError, rec.Code)

	var rows int
	require.NoError(t, db.Get(&rows, `SELECT COUNT(*) FROM idempotency_keys WHERE key = ?`, "k1"))
	assert.Zero(t, rows, "a panicked request must release its reservation")
}

func TestIdempotency_ExcludedPath(t *testing.T) {
	db := newIdempotencyTestDB(t)
	h := &countingHandler{status: http.StatusOK, body: `{}`}
	handler := Idempotency(db)(h)

	doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/ai/chat", "k1")
	doIdempotentRequest(t, handler, http.MethodPost, "/api/v1/ai/chat", "k1")

	assert.Equal(t, 2, h.count, "the streaming chat endpoint is never captured")
}

func TestClearInFlightIdempotencyKeys(t *testing.T) {
	db := newIdempotencyTestDB(t)
	_, err := db.Exec(`INSERT INTO idempotency_keys (key, method, path, status, response) VALUES
		('in-flight', 'POST', '/a', 0, ''),
		('completed', 'POST', '/a', 201, '{"id":"n1"}')`)
	require.NoError(t, err)

	require.NoError(t, ClearInFlightIdempotencyKeys(context.Background(), db))

	var keys []string
	require.NoError(t, db.Select(&keys, `SELECT key FROM idempotency_keys ORDER BY key`))
	assert.Equal(t, []string{"completed"}, keys,
		"only the reservation no live request can own is cleared")
}

func TestRunIdempotencyPurge(t *testing.T) {
	db := newIdempotencyTestDB(t)
	_, err := db.Exec(`INSERT INTO idempotency_keys (key, method, path, created_at) VALUES
		('old', 'POST', '/a', datetime('now', '-8 days')),
		('fresh', 'POST', '/a', CURRENT_TIMESTAMP)`)
	require.NoError(t, err)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		RunIdempotencyPurge(ctx, db)
		close(done)
	}()

	require.Eventually(t, func() bool {
		var remaining int
		if err := db.Get(&remaining, `SELECT COUNT(*) FROM idempotency_keys WHERE key = 'old'`); err != nil {
			return false
		}
		return remaining == 0
	}, 2*time.Second, 10*time.Millisecond, "the immediate purge must remove rows older than 7 days")

	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("RunIdempotencyPurge did not stop after context cancellation")
	}

	var fresh int
	require.NoError(t, db.Get(&fresh, `SELECT COUNT(*) FROM idempotency_keys WHERE key = 'fresh'`))
	assert.Equal(t, 1, fresh, "a fresh row must survive the purge")
}

// recoverer mirrors the production Recoverer placement: it sits outside the
// idempotency middleware so a panicking handler is contained after the
// middleware's deferred cleanup has run.
func recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				w.WriteHeader(http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}
