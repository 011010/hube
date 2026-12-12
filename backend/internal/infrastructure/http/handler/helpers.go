package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/husari/hube/internal/infrastructure/http/middleware"
)

// expectedUpdatedAtHeader carries the client's last known updated_at so a
// replayed write can be rejected when the entity changed meanwhile.
const expectedUpdatedAtHeader = "X-Expected-Updated-At"

// checkPrecondition enforces the optional X-Expected-Updated-At header. It
// returns true when the caller may continue: no header keeps the old
// behaviour, and a header matching updatedAt passes. A malformed header is a
// 400; a stale version writes 409 with the current entity and returns false.
//
// A zero updatedAt means the entity has no version to compare (the apps table
// has no timestamp column; adding one is out of scope), so the header is
// ignored and the write proceeds.
func checkPrecondition(w http.ResponseWriter, r *http.Request, updatedAt time.Time, current any) bool {
	if updatedAt.IsZero() {
		return true
	}
	raw := r.Header.Get(expectedUpdatedAtHeader)
	if raw == "" {
		return true
	}
	expected, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid %s", expectedUpdatedAtHeader))
		return false
	}
	if !updatedAt.Equal(expected) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "conflict", "current": current})
		return false
	}
	return true
}

// normalizeClientID validates an optional client-generated id. Empty means
// "let the repository generate one"; anything else must be a UUID.
func normalizeClientID(id *string) error {
	if id == nil || *id == "" {
		return nil
	}
	if _, err := uuid.Parse(*id); err != nil {
		return fmt.Errorf("id must be a UUID")
	}
	return nil
}

// RequireAdmin is a router middleware for admin-only routes. It expects Auth
// to have run already; without an identity the request is unauthorized.
func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := middleware.FromContext(r.Context())
		if id == nil {
			writeError(w, http.StatusUnauthorized, nil)
			return
		}
		if !id.IsAdmin {
			writeError(w, http.StatusForbidden, fmt.Errorf("admin access required"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, err error) {
	msg := "internal server error"
	if status < 500 && err != nil {
		msg = err.Error()
	}
	writeJSON(w, status, map[string]string{"error": msg})
}
