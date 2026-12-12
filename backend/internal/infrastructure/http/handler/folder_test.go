package handler

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

// TestFolder_UpdateVersionPrecondition covers the folder PUT, which had no
// Get of its own before the version precondition needed the stored copy.
func TestFolder_UpdateVersionPrecondition(t *testing.T) {
	srv := newTestServer(t)
	base := srv.URL + "/api/v1/folders"

	resp := mustPost(t, base, `{"name":"Parent"}`)
	var created map[string]any
	mustDecode(t, resp, &created)
	id := created["id"].(string)
	folderURL := resourceURL(srv.URL, "folders", id)
	baseVersion := created["updated_at"].(string)

	// A replay based on the stored version is accepted.
	resp = mustPutWithVersion(t, folderURL, `{"name":"Renamed"}`, baseVersion)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	resp.Body.Close()

	// The same base version is stale after that write.
	resp = mustPutWithVersion(t, folderURL, `{"name":"Lost"}`, baseVersion)
	assert.Equal(t, http.StatusConflict, resp.StatusCode)
	resp.Body.Close()

	// No header keeps the old behaviour.
	resp = mustPut(t, folderURL, `{"name":"No header"}`)
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	resp.Body.Close()

	// A missing folder is a 404 instead of the old silent no-op update.
	resp = mustPut(t, resourceURL(srv.URL, "folders", "missing"), `{"name":"Nope"}`)
	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	resp.Body.Close()
}
