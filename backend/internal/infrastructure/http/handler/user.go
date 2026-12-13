package handler

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	appuser "github.com/husari/hube/internal/application/user"
	domain "github.com/husari/hube/internal/domain/user"
	"github.com/husari/hube/internal/infrastructure/http/middleware"
)

type UserHandler struct{ svc *appuser.Service }

func NewUserHandler(svc *appuser.Service) *UserHandler { return &UserHandler{svc: svc} }

// AuthRoutes are the public auth endpoints plus the authenticated me/logout.
func (h *UserHandler) AuthRoutes() func(r chi.Router) {
	return func(r chi.Router) {
		r.Get("/status", h.status)
		r.Post("/register", h.register)
		r.Post("/login", h.login)
		r.Post("/logout", h.logout)
		r.Get("/me", h.me)
	}
}

func (h *UserHandler) status(w http.ResponseWriter, r *http.Request) {
	status, err := h.svc.Status(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

// AdminRoutes manage accounts; the router mounts them behind RequireAdmin.
func (h *UserHandler) AdminRoutes() func(r chi.Router) {
	return func(r chi.Router) {
		r.Get("/", h.list)
		r.Post("/", h.create)
		r.Put("/{id}", h.update)
		r.Delete("/{id}", h.delete)
	}
}

type credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (h *UserHandler) register(w http.ResponseWriter, r *http.Request) {
	var body credentials
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	res, err := h.svc.Register(r.Context(), body.Username, body.Password)
	if err != nil {
		h.writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, res)
}

func (h *UserHandler) login(w http.ResponseWriter, r *http.Request) {
	var body credentials
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	res, err := h.svc.Login(r.Context(), body.Username, body.Password)
	if err != nil {
		h.writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *UserHandler) logout(w http.ResponseWriter, r *http.Request) {
	id := middleware.FromContext(r.Context())
	if id == nil {
		writeError(w, http.StatusUnauthorized, nil)
		return
	}
	// A legacy token has no session row to revoke.
	if !id.Legacy {
		if err := h.svc.Logout(r.Context(), id.Token); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *UserHandler) me(w http.ResponseWriter, r *http.Request) {
	id := middleware.FromContext(r.Context())
	if id == nil {
		writeError(w, http.StatusUnauthorized, nil)
		return
	}
	if id.Legacy {
		// The static token is an admin credential, not an account.
		writeJSON(w, http.StatusOK, map[string]any{
			"id": middleware.LegacyUserID, "username": "admin", "is_admin": true, "legacy": true,
		})
		return
	}
	u, err := h.svc.Authenticate(r.Context(), id.Token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, nil)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func (h *UserHandler) list(w http.ResponseWriter, r *http.Request) {
	users, err := h.svc.List(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, users)
}

func (h *UserHandler) create(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
		IsAdmin  bool   `json:"is_admin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	u, err := h.svc.CreateAsAdmin(r.Context(), body.Username, body.Password, body.IsAdmin)
	if err != nil {
		h.writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, u)
}

func (h *UserHandler) update(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IsAdmin  bool   `json:"is_admin"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	u, err := h.svc.UpdateAsAdmin(r.Context(), chi.URLParam(r, "id"), body.IsAdmin, body.Password)
	if err != nil {
		h.writeUserError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func (h *UserHandler) delete(w http.ResponseWriter, r *http.Request) {
	id := middleware.FromContext(r.Context())
	if id == nil {
		writeError(w, http.StatusUnauthorized, nil)
		return
	}
	if err := h.svc.DeleteAsAdmin(r.Context(), chi.URLParam(r, "id"), id.UserID); err != nil {
		h.writeUserError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// writeUserError maps the domain and application errors to status codes.
func (h *UserHandler) writeUserError(w http.ResponseWriter, err error) {
	var validation *domain.ValidationError
	switch {
	case errors.As(err, &validation):
		writeError(w, http.StatusBadRequest, validation)
	case errors.Is(err, domain.ErrInvalidCredentials), errors.Is(err, appuser.ErrUnauthorized):
		writeError(w, http.StatusUnauthorized, err)
	case errors.Is(err, domain.ErrUsernameTaken), errors.Is(err, appuser.ErrRegistrationClosed),
		errors.Is(err, appuser.ErrLastAdmin):
		writeError(w, http.StatusConflict, err)
	case errors.Is(err, domain.ErrNotFound):
		writeError(w, http.StatusNotFound, nil)
	default:
		writeError(w, http.StatusInternalServerError, err)
	}
}
