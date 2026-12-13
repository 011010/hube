package middleware

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/husari/hube/internal/domain/identity"
	"github.com/jmoiron/sqlx"
)

// IdempotencyKeyHeader is the request header that carries the client-generated
// key. Every retry of the same user action reuses the same key.
const IdempotencyKeyHeader = "Idempotency-Key"

// excludedPath is the streaming SSE endpoint: its response cannot be buffered,
// so it is never captured.
const excludedPath = "/api/v1/ai/chat"

// maxIdempotentBody bounds the stored response. Entity JSON is far smaller;
// anything larger is streamed through without being stored.
const maxIdempotentBody = 1 << 20 // 1 MB

type idempotencyRow struct {
	Method   string `db:"method"`
	Path     string `db:"path"`
	Status   int    `db:"status"`
	Response string `db:"response"`
}

// Idempotency returns middleware that makes mutating requests safe to retry.
// A request is only intercepted when it carries the Idempotency-Key header, so
// the CLI and curl keep working unchanged. The first execution stores its
// status and body; later requests with the same key replay them instead of
// running the handler again.
func Idempotency(db *sqlx.DB) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			key := r.Header.Get(IdempotencyKeyHeader)
			if key == "" || isSafeMethod(r.Method) || r.URL.Path == excludedPath {
				next.ServeHTTP(w, r)
				return
			}
			// Keys are scoped per user: two users replaying the same
			// client-generated key must never see each other's response.
			userID := identity.ID(r.Context())
			key = scopedKey(userID, key)

			row, found, err := findIdempotencyRow(r.Context(), db, key)
			if err != nil {
				writeMiddlewareJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal server error"})
				return
			}
			if found {
				replayOrReject(w, r, row)
				return
			}

			res, err := db.ExecContext(r.Context(),
				`INSERT OR IGNORE INTO idempotency_keys (key, method, path, user_id) VALUES (?, ?, ?, ?)`,
				key, r.Method, r.URL.Path, userID)
			if err != nil {
				writeMiddlewareJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal server error"})
				return
			}
			if inserted, _ := res.RowsAffected(); inserted == 0 {
				// Another request reserved the key between the lookup and the
				// insert.
				row, found, err = findIdempotencyRow(r.Context(), db, key)
				if err != nil {
					writeMiddlewareJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal server error"})
					return
				}
				if found {
					replayOrReject(w, r, row)
					return
				}
				writeMiddlewareJSON(w, http.StatusConflict, map[string]string{"error": "in progress"})
				return
			}

			cw := &captureWriter{ResponseWriter: w, status: http.StatusOK}
			// The request context is cancelled when the client disconnects;
			// storing the result must not depend on the client still waiting.
			storeCtx := context.WithoutCancel(r.Context())
			stored := false
			// A panic (the Recoverer sits outside) or an unstorable response
			// releases the reservation so a retry can execute.
			defer func() {
				if !stored {
					_, _ = db.ExecContext(storeCtx, `DELETE FROM idempotency_keys WHERE key = ?`, key)
				}
			}()

			next.ServeHTTP(cw, r)
			if cw.overflowed {
				return
			}
			if _, err := db.ExecContext(storeCtx,
				`UPDATE idempotency_keys SET status = ?, response = ? WHERE key = ?`,
				cw.status, cw.buf.String(), key); err != nil {
				log.Printf("idempotency: store response for key %s: %v", key, err)
				return
			}
			stored = true
		})
	}
}

// ClearInFlightIdempotencyKeys deletes reservations left behind by a process
// that died between reserving a key and storing its response. It runs once at
// boot, before the server accepts requests, when no live request can own a
// status = 0 row; otherwise every replay of that key would get a 409
// "in progress" and stall the client queue.
func ClearInFlightIdempotencyKeys(ctx context.Context, db *sqlx.DB) error {
	_, err := db.ExecContext(ctx, `DELETE FROM idempotency_keys WHERE status = 0`)
	return err
}

// RunIdempotencyPurge deletes idempotency rows older than 7 days once
// immediately and then every hour until ctx is cancelled.
func RunIdempotencyPurge(ctx context.Context, db *sqlx.DB) {
	const purgeSQL = `DELETE FROM idempotency_keys WHERE created_at < datetime('now', '-7 days')`
	purge := func() {
		if _, err := db.ExecContext(ctx, purgeSQL); err != nil && ctx.Err() == nil {
			log.Printf("idempotency: purge: %v", err)
		}
	}

	purge()
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			purge()
		}
	}
}

func findIdempotencyRow(ctx context.Context, db *sqlx.DB, key string) (idempotencyRow, bool, error) {
	var row idempotencyRow
	err := db.GetContext(ctx, &row,
		`SELECT method, path, status, response FROM idempotency_keys WHERE key = ?`, key)
	if errors.Is(err, sql.ErrNoRows) {
		return idempotencyRow{}, false, nil
	}
	if err != nil {
		return idempotencyRow{}, false, err
	}
	return row, true, nil
}

// replayOrReject answers a request whose key is already stored: a completed
// matching request replays its response, a still-open one is in progress, and
// a key used for a different request is rejected.
func replayOrReject(w http.ResponseWriter, r *http.Request, row idempotencyRow) {
	if row.Method != r.Method || row.Path != r.URL.Path {
		writeMiddlewareJSON(w, http.StatusUnprocessableEntity,
			map[string]string{"error": "idempotency key reused with a different request"})
		return
	}
	if row.Status == 0 {
		writeMiddlewareJSON(w, http.StatusConflict, map[string]string{"error": "in progress"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Idempotent-Replayed", "true")
	w.WriteHeader(row.Status)
	_, _ = w.Write([]byte(row.Response))
}

func isSafeMethod(method string) bool {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	default:
		return false
	}
}

// scopedKey namespaces a client key by user so equal keys from different users
// never collide in the shared idempotency table.
func scopedKey(userID, key string) string {
	if userID == "" {
		return key
	}
	return userID + ":" + key
}

func writeMiddlewareJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// captureWriter streams the response through to the client while remembering
// the status (200 by default) and a bounded copy of the body.
type captureWriter struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
	buf         bytes.Buffer
	overflowed  bool
}

func (w *captureWriter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *captureWriter) Write(p []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	n, err := w.ResponseWriter.Write(p)
	if !w.overflowed {
		if w.buf.Len()+len(p) > maxIdempotentBody {
			w.overflowed = true
			w.buf.Reset()
		} else {
			w.buf.Write(p)
		}
	}
	return n, err
}

// Flush forwards to the underlying writer when it can flush, so streaming
// handlers that are not excluded keep working through the capture writer.
func (w *captureWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
