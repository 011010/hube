package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	appapp "github.com/husari/hube/internal/application/app"
	appdiagram "github.com/husari/hube/internal/application/diagram"
	appevent "github.com/husari/hube/internal/application/event"
	appfolder "github.com/husari/hube/internal/application/folder"
	appnote "github.com/husari/hube/internal/application/note"
	appproject "github.com/husari/hube/internal/application/project"
	appsetting "github.com/husari/hube/internal/application/setting"
	apptask "github.com/husari/hube/internal/application/task"
	appuser "github.com/husari/hube/internal/application/user"
	appwishlist "github.com/husari/hube/internal/application/wishlist"
	"github.com/husari/hube/internal/infrastructure/http/middleware"
	"github.com/husari/hube/internal/infrastructure/sqlite"
)

// testToken is the bearer token the test router requires; the must* helpers
// attach it to every request, mirroring the production auth middleware.
const testToken = "test-token"

// fakeExtractor is the appnote.PageExtractor wired into every test server's
// clip service. Tests configure page or err after newTestServer returns;
// calls counts invocations so tests can assert whether the service reached
// the extractor at all. The zero value extracts a fixed valid page.
type fakeExtractor struct {
	page  *appnote.ExtractedPage
	err   error
	calls int
}

func (f *fakeExtractor) Extract(_ context.Context, _ string) (*appnote.ExtractedPage, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if f.page != nil {
		page := *f.page
		return &page, nil
	}
	return &appnote.ExtractedPage{Title: "Faked page", ContentMarkdown: "Hello *world*."}, nil
}

// clipFake is the instance behind the most recent test server. newTestServer
// replaces it on every call, so each test starts from a clean fake and reads
// its fields through the package variable. Safe only because this package's
// tests run sequentially (no t.Parallel) â€” a future parallel test must switch
// to per-server fake instances instead of the shared package variable.
var clipFake *fakeExtractor

func newTestServer(t *testing.T) *httptest.Server {
	t.Helper()

	db, err := sqlite.Open(":memory:")
	if err != nil {
		t.Fatalf("open in-memory sqlite: %v", err)
	}

	taskRepo := sqlite.NewTaskRepo(db)
	eventRepo := sqlite.NewEventRepo(db)
	appRepo := sqlite.NewAppRepo(db)
	noteRepo := sqlite.NewNoteRepo(db)
	folderRepo := sqlite.NewFolderRepo(db)
	projectRepo := sqlite.NewProjectRepo(db)
	wishlistRepo := sqlite.NewWishlistRepo(db)
	diagramRepo := sqlite.NewDiagramRepo(db)
	settingRepo := sqlite.NewSettingRepo(db)

	taskSvc := apptask.NewService(taskRepo)
	eventSvc := appevent.NewService(eventRepo)
	appSvc := appapp.NewService(appRepo)
	noteSvc := appnote.NewService(noteRepo)
	clipFake = &fakeExtractor{}
	clipSvc := appnote.NewClipService(noteRepo, clipFake)
	folderSvc := appfolder.NewService(folderRepo)
	projectSvc := appproject.NewService(projectRepo)
	wishlistSvc := appwishlist.NewService(wishlistRepo)
	diagramSvc := appdiagram.NewService(diagramRepo)
	settingSvc := appsetting.NewService(settingRepo)
	userRepo := sqlite.NewUserRepo(db)
	userSvc := appuser.NewService(userRepo, sqlite.NewSessionRepo(db), false)

	r := chi.NewRouter()
	r.Use(chimiddleware.Recoverer)
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			req.Body = http.MaxBytesReader(w, req.Body, 2<<20) // 2 MB
			next.ServeHTTP(w, req)
		})
	})
	r.Use(middleware.Auth(testToken, "", func(ctx context.Context, token string) (string, bool, bool) {
		u, err := userSvc.Authenticate(ctx, token)
		if err != nil {
			return "", false, false
		}
		return u.ID, u.IsAdmin, true
	}))

	r.Route("/api/v1", func(r chi.Router) {
		uh := NewUserHandler(userSvc)
		r.Route("/auth", uh.AuthRoutes())
		r.Group(func(r chi.Router) {
			r.Use(RequireAdmin)
			r.Route("/users", uh.AdminRoutes())
		})
		r.Route("/tasks", NewTaskHandler(taskSvc).Routes())
		r.Route("/events", NewEventHandler(eventSvc).Routes())
		r.Route("/apps", NewAppHandler(appSvc).Routes())
		r.Route("/notes", NewNoteHandler(noteSvc, nil, clipSvc).Routes())
		r.Route("/folders", NewFolderHandler(folderSvc).Routes())
		r.Route("/projects", NewProjectHandler(projectSvc).Routes())
		r.Route("/wishlist", NewWishlistHandler(wishlistSvc).Routes())
		r.Route("/diagrams", NewDiagramHandler(diagramSvc).Routes())
		sh := NewSettingHandler(settingSvc)
		r.Get("/settings", sh.Get)
		r.Put("/settings", sh.Put)
	})

	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	srv := httptest.NewServer(r)
	t.Cleanup(func() {
		srv.Close()
		db.Close()
	})
	return srv
}

// mustDo sends req with the test bearer token attached and returns the response.
func mustDo(t *testing.T, req *http.Request) *http.Response {
	t.Helper()
	req.Header.Set("Authorization", "Bearer "+testToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", req.Method, req.URL, err)
	}
	return resp
}

// mustPost sends a POST request with a JSON body and returns the response.
func mustPost(t *testing.T, url, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body)) //nolint:noctx
	if err != nil {
		t.Fatalf("new POST request %s: %v", url, err)
	}
	req.Header.Set("Content-Type", "application/json")
	return mustDo(t, req)
}

// mustGet sends a GET request and returns the response.
func mustGet(t *testing.T, url string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, url, nil) //nolint:noctx
	if err != nil {
		t.Fatalf("new GET request %s: %v", url, err)
	}
	return mustDo(t, req)
}

// mustPut sends a PUT request with a JSON body and returns the response.
func mustPut(t *testing.T, url, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPut, url, strings.NewReader(body))
	if err != nil {
		t.Fatalf("new PUT request %s: %v", url, err)
	}
	req.Header.Set("Content-Type", "application/json")
	return mustDo(t, req)
}

// mustDelete sends a DELETE request and returns the response.
func mustDelete(t *testing.T, url string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodDelete, url, nil)
	if err != nil {
		t.Fatalf("new DELETE request %s: %v", url, err)
	}
	return mustDo(t, req)
}

// mustDecode decodes the JSON body of a response into v, then closes the body.
func mustDecode(t *testing.T, resp *http.Response, v any) {
	t.Helper()
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(v); err != nil {
		t.Fatalf("decode response body: %v", err)
	}
}

// mustPostRaw sends a POST with raw bytes (used for body-limit tests).
func mustPostRaw(t *testing.T, url string, body []byte) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body)) //nolint:noctx
	if err != nil {
		t.Fatalf("new POST request %s: %v", url, err)
	}
	req.Header.Set("Content-Type", "application/json")
	return mustDo(t, req)
}

// resourceURL builds /api/v1/<resource>/<id>.
func resourceURL(base, resource, id string) string {
	return fmt.Sprintf("%s/api/v1/%s/%s", base, resource, id)
}


