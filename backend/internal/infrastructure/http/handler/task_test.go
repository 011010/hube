package handler

import (
	"bytes"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
)

func TestTask_CRUD(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	// Create
	resp := mustPost(t, base, `{"title":"Test task","priority":"high","status":"todo"}`)
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	id, ok := created["id"].(string)
	assert.True(t, ok, "id should be a string")
	assert.NotEmpty(t, id)

	// List — expect exactly one item
	resp = mustGet(t, base)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	var list []map[string]any
	mustDecode(t, resp, &list)
	assert.Len(t, list, 1)

	// Get by ID
	resp = mustGet(t, resourceURL(srv.URL, "tasks", id))
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	var fetched map[string]any
	mustDecode(t, resp, &fetched)
	assert.Equal(t, id, fetched["id"])
	assert.Equal(t, "Test task", fetched["title"])

	// Partial PUT — only update status
	resp = mustPut(t, resourceURL(srv.URL, "tasks", id), `{"status":"done"}`)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	var updated map[string]any
	mustDecode(t, resp, &updated)
	assert.Equal(t, "done", updated["status"])
	// title and priority must be preserved because handler reads existing first
	assert.Equal(t, "Test task", updated["title"])
	assert.Equal(t, "high", updated["priority"])

	// Delete
	resp = mustDelete(t, resourceURL(srv.URL, "tasks", id))
	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	resp.Body.Close()

	// Get after delete — must be 404
	resp = mustGet(t, resourceURL(srv.URL, "tasks", id))
	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	resp.Body.Close()
}

func TestTask_PartialPUT_PreservesFields(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	resp := mustPost(t, base, `{"title":"Important task","description":"Some details","priority":"high","status":"todo"}`)
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	id := created["id"].(string)

	// PUT with only status — other fields should survive
	resp = mustPut(t, resourceURL(srv.URL, "tasks", id), `{"status":"done"}`)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	var updated map[string]any
	mustDecode(t, resp, &updated)

	assert.Equal(t, "done", updated["status"])
	assert.Equal(t, "Important task", updated["title"])
	assert.Equal(t, "Some details", updated["description"])
	assert.Equal(t, "high", updated["priority"])
}

func TestTask_BodyLimit(t *testing.T) {
	srv := newTestServer(t)

	// 3 MB body — exceeds the 2 MB limit set in the router
	body := bytes.Repeat([]byte("x"), 3<<20)
	resp := mustPostRaw(t, srv.URL+"/api/v1/tasks", body)
	defer resp.Body.Close()
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestTask_NotFound_MasksInternalError(t *testing.T) {
	srv := newTestServer(t)

	resp := mustGet(t, resourceURL(srv.URL, "tasks", "nonexistent-id"))
	assert.Equal(t, http.StatusNotFound, resp.StatusCode)

	var body map[string]any
	mustDecode(t, resp, &body)

	errMsg, _ := body["error"].(string)
	assert.False(t, strings.Contains(errMsg, "sql:"),
		"error message must not leak internal sql details, got: %q", errMsg)
	assert.Equal(t, "internal server error", errMsg)
}

func TestTask_RejectsInvalidPayloads(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	// Every one of these used to return 201 and persist as written: the
	// entity had no Validate, the service called none, and the schema has
	// no CHECK constraints.
	tests := []struct {
		name string
		body string
	}{
		{"empty title", `{"title":"","priority":"high"}`},
		{"whitespace-only title", `{"title":"   ","priority":"high"}`},
		{"unknown priority", `{"title":"Test task","priority":"banana"}`},
		{"unknown recurrence", `{"title":"Test task","recurrence":"fortnightly"}`},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			resp := mustPost(t, base, tc.body)
			assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
		})
	}

	// Nothing from the rejected batch reached the database.
	resp := mustGet(t, base)
	var list []map[string]any
	mustDecode(t, resp, &list)
	assert.Empty(t, list)
}

func TestTask_UpdateRejectsInvalidStatus(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	resp := mustPost(t, base, `{"title":"Test task","priority":"high"}`)
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	id := created["id"].(string)

	// Create coerces status to todo, so an invalid status can only be
	// reached through update — which is exactly where it must be caught.
	resp = mustPut(t, resourceURL(srv.URL, "tasks", id), `{"status":"not-a-status"}`)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)

	resp = mustGet(t, resourceURL(srv.URL, "tasks", id))
	var fetched map[string]any
	mustDecode(t, resp, &fetched)
	assert.Equal(t, "todo", fetched["status"], "the rejected update must not have been applied")
}

func TestTask_CreateAcceptsDateOnlyDueDate(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	// The task modal is an <input type="date">, so the client posts a bare
	// calendar day ("YYYY-MM-DD"). The API used to answer 400 because
	// DueDate was a *time.Time, whose JSON decoder only accepts RFC3339.
	resp := mustPost(t, base, `{"title":"Ship it","due_date":"2026-10-13"}`)
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	assert.Equal(t, "2026-10-13", created["due_date"])

	// The day must survive the storage round-trip too, not just the response.
	id := created["id"].(string)
	resp = mustGet(t, resourceURL(srv.URL, "tasks", id))
	var fetched map[string]any
	mustDecode(t, resp, &fetched)
	assert.Equal(t, "2026-10-13", fetched["due_date"])
}

func TestTask_CreateNormalizesFullTimestampToCalendarDay(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	// The documented ISO 8601 form carries a time; it is reduced to the
	// calendar day so the stored value is uniform.
	resp := mustPost(t, base, `{"title":"Ship it","due_date":"2025-12-31T00:00:00Z"}`)
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	assert.Equal(t, "2025-12-31", created["due_date"])
}

func TestTask_CreateRejectsMalformedDueDate(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	resp := mustPost(t, base, `{"title":"Ship it","due_date":"13/10/2026"}`)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()
}

func TestTask_CreateAcceptsClientGeneratedID(t *testing.T) {
	srv := newTestServer(t)
	id := uuid.NewString()

	// A client creating a task offline picks the id itself so the queued
	// create stays deterministic when it is replayed.
	resp := mustPost(t, srv.URL+"/api/v1/tasks", fmt.Sprintf(`{"id":%q,"title":"offline note"}`, id))
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	assert.Equal(t, id, created["id"])

	// The chosen id is what was persisted, not just echoed back.
	resp = mustGet(t, resourceURL(srv.URL, "tasks", id))
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	var fetched map[string]any
	mustDecode(t, resp, &fetched)
	assert.Equal(t, id, fetched["id"])
}

func TestTask_CreateRejectsMalformedID(t *testing.T) {
	srv := newTestServer(t)

	resp := mustPost(t, srv.URL+"/api/v1/tasks", `{"id":"not-a-uuid","title":"x"}`)
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()
}

func TestTask_CreateCoercesStatusToTodo(t *testing.T) {
	srv := newTestServer(t)

	// Pinning a deliberate product rule: a new task always starts in todo,
	// so a caller asking for done is corrected rather than rejected.
	resp := mustPost(t, srv.URL+"/api/v1/tasks", `{"title":"Test task","status":"done"}`)
	assert.Equal(t, http.StatusCreated, resp.StatusCode)
	var created map[string]any
	mustDecode(t, resp, &created)
	assert.Equal(t, "todo", created["status"])
}

func TestTask_UpdateRejectsStaleBaseVersion(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	resp := mustPost(t, base, `{"title":"Versioned task"}`)
	var created map[string]any
	mustDecode(t, resp, &created)
	id := created["id"].(string)
	taskURL := resourceURL(srv.URL, "tasks", id)
	baseVersion := updatedAtOf(t, taskURL)

	// A replay based on the stored version is accepted.
	resp = mustPutWithVersion(t, taskURL, `{"status":"done"}`, baseVersion)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	resp.Body.Close()

	// The same base version is stale after that write: 409 with the task.
	resp = mustPutWithVersion(t, taskURL, `{"status":"todo"}`, baseVersion)
	assert.Equal(t, http.StatusConflict, resp.StatusCode)
	var conflict map[string]any
	mustDecode(t, resp, &conflict)
	assert.Equal(t, "conflict", conflict["error"])
	current, ok := conflict["current"].(map[string]any)
	if assert.True(t, ok, "expected current entity in conflict body, got %#v", conflict["current"]) {
		assert.Equal(t, id, current["id"])
		assert.Equal(t, "done", current["status"])
	}
}

func TestTask_UpdateMalformedPrecondition(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/tasks"

	resp := mustPost(t, base, `{"title":"Malformed"}`)
	var created map[string]any
	mustDecode(t, resp, &created)
	id := created["id"].(string)

	resp = mustPutWithVersion(t, resourceURL(srv.URL, "tasks", id), `{"status":"done"}`, "yesterday")
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	resp.Body.Close()
}
