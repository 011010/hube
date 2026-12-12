package http

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	appai "github.com/husari/hube/internal/application/ai"
	appapp "github.com/husari/hube/internal/application/app"
	"github.com/husari/hube/internal/application/backup"
	appdiagram "github.com/husari/hube/internal/application/diagram"
	appemail "github.com/husari/hube/internal/application/email"
	appevent "github.com/husari/hube/internal/application/event"
	appfolder "github.com/husari/hube/internal/application/folder"
	appnote "github.com/husari/hube/internal/application/note"
	appproject "github.com/husari/hube/internal/application/project"
	appsetting "github.com/husari/hube/internal/application/setting"
	apptask "github.com/husari/hube/internal/application/task"
	appuser "github.com/husari/hube/internal/application/user"
	appwishlist "github.com/husari/hube/internal/application/wishlist"
	"github.com/husari/hube/internal/infrastructure/external"
	"github.com/husari/hube/internal/infrastructure/http/handler"
	"github.com/husari/hube/internal/infrastructure/http/middleware"
)

// allowedHeaders are the request headers a browser may send cross-origin.
// Every custom header the API reads must be listed here or its preflight
// fails and the request never reaches the server.
var allowedHeaders = []string{
	"Accept",
	"Authorization",
	"Content-Type",
	"Idempotency-Key",
	"X-Expected-Updated-At",
}

// exposedHeaders are the response headers a browser may read cross-origin.
// Without them a successful replay hides its marker behind the CORS boundary.
var exposedHeaders = []string{"Idempotent-Replayed"}

func NewRouter(
	taskSvc *apptask.Service,
	eventSvc *appevent.Service,
	appSvc *appapp.Service,
	noteSvc *appnote.Service,
	folderSvc *appfolder.Service,
	projectSvc *appproject.Service,
	settingSvc *appsetting.Service,
	wishlistSvc *appwishlist.Service,
	diagramSvc *appdiagram.Service,
	ragSvc *appnote.RAGService,
	clipSvc *appnote.ClipService,
	emailSvc *appemail.Service,
	moneyMonkey *external.MoneyMonkeyClient,
	payPinga *external.PayPingaClient,
	claude *external.ClaudeClient,
	openai *external.OpenAIClient,
	hubExec *appai.HubExecutor,
	backupSvc *backup.Service,
	exportSvc *backup.ExportService,
	userSvc *appuser.Service,
	legacyUserID string,
	allowedOrigins []string,
	apiToken string,
	idem func(http.Handler) http.Handler,
) http.Handler {
	r := chi.NewRouter()

	r.Use(chimiddleware.Logger)
	r.Use(chimiddleware.Recoverer)
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			r.Body = http.MaxBytesReader(w, r.Body, 2<<20) // 2 MB
			next.ServeHTTP(w, r)
		})
	})
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins: allowedOrigins,
		AllowedMethods: []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders: allowedHeaders,
		ExposedHeaders: exposedHeaders,
	}))
	// Auth runs after CORS so that 401 responses still carry CORS headers and
	// browsers can read the status code instead of a CORS error.
	r.Use(middleware.Auth(apiToken, legacyUserID, func(ctx context.Context, token string) (string, bool, bool) {
		u, err := userSvc.Authenticate(ctx, token)
		if err != nil {
			return "", false, false
		}
		return u.ID, u.IsAdmin, true
	}))
	// Idempotency runs inside Auth: only authenticated mutating requests are
	// captured, and the Recoverer outside still contains a panicking handler.
	r.Use(idem)

	r.Route("/api/v1", func(r chi.Router) {
		uh := handler.NewUserHandler(userSvc)
		r.Route("/auth", uh.AuthRoutes())
		r.Group(func(r chi.Router) {
			r.Use(handler.RequireAdmin)
			r.Route("/users", uh.AdminRoutes())
		})
		r.Route("/tasks", handler.NewTaskHandler(taskSvc).Routes())
		r.Route("/events", handler.NewEventHandler(eventSvc).Routes())
		r.Route("/apps", handler.NewAppHandler(appSvc).Routes())
		r.Route("/notes", handler.NewNoteHandler(noteSvc, ragSvc, clipSvc).Routes())
		r.Route("/folders", handler.NewFolderHandler(folderSvc).Routes())
		r.Route("/projects", handler.NewProjectHandler(projectSvc).Routes())
		r.Route("/wishlist", handler.NewWishlistHandler(wishlistSvc).Routes())
		r.Route("/diagrams", handler.NewDiagramHandler(diagramSvc).Routes())
		sh := handler.NewSettingHandler(settingSvc)
		r.Get("/settings", sh.Get)
		r.Put("/settings", sh.Put)
		eh := handler.NewEmailHandler(emailSvc)
		r.Post("/email/digest", eh.SendDigest)
		r.Get("/finance/summary", handler.NewFinanceHandler(moneyMonkey).Summary)
		r.Get("/cards/summary", handler.NewCardTrackerHandler(payPinga).Summary)
		r.Post("/ai/chat", handler.NewAIHandler(settingSvc, claude, openai, hubExec).Chat)

		if backupSvc != nil || exportSvc != nil {
			bh := handler.NewBackupHandler(backupSvc, exportSvc)
			r.Post("/backup", bh.CreateBackup)
			r.Get("/export", bh.Export)
		}
	})

	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	return r
}
