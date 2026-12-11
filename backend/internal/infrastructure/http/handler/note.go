package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/go-chi/chi/v5"
	appnote "github.com/husari/hube/internal/application/note"
	"github.com/husari/hube/internal/domain/note"
	"github.com/husari/hube/internal/infrastructure/external"
)

type NoteHandler struct {
	svc     *appnote.Service
	rag     *appnote.RAGService
	clipSvc *appnote.ClipService
}

func NewNoteHandler(svc *appnote.Service, rag *appnote.RAGService, clipSvc *appnote.ClipService) *NoteHandler {
	return &NoteHandler{svc: svc, rag: rag, clipSvc: clipSvc}
}

func (h *NoteHandler) Routes() func(chi.Router) {
	return func(r chi.Router) {
		r.Get("/", h.list)
		r.Get("/search", h.search)
		r.Get("/graph", h.graph)
		r.Post("/semantic-search", h.semanticSearch)
		r.Post("/clip", h.clip)
		r.Post("/", h.create)
		r.Get("/{id}", h.get)
		r.Get("/{id}/backlinks", h.getBacklinks)
		r.Get("/{id}/export", h.exportAgent)
		r.Get("/{id}/properties", h.getProperties)
		r.Put("/{id}", h.update)
		r.Put("/{id}/properties", h.putProperties)
		r.Delete("/{id}", h.delete)
	}
}

func (h *NoteHandler) list(w http.ResponseWriter, r *http.Request) {
	var folderID *string
	if f := r.URL.Query().Get("folder_id"); f != "" {
		folderID = &f
	}
	notes, err := h.svc.List(r.Context(), folderID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, notes)
}

func (h *NoteHandler) search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	if q == "" {
		writeJSON(w, http.StatusOK, []note.Note{})
		return
	}
	notes, err := h.svc.Search(r.Context(), q)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, notes)
}

func (h *NoteHandler) graph(w http.ResponseWriter, r *http.Request) {
	g, err := h.svc.Graph(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, g)
}

func (h *NoteHandler) get(w http.ResponseWriter, r *http.Request) {
	n, err := h.svc.Get(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if n == nil {
		writeError(w, http.StatusNotFound, nil)
		return
	}
	writeJSON(w, http.StatusOK, n)
}

// getBacklinks lists the notes referencing the requested note. The service
// signals a missing note with a nil slice; an existing note with no backlinks
// is a non-nil empty slice and serializes as [].
func (h *NoteHandler) getBacklinks(w http.ResponseWriter, r *http.Request) {
	backlinks, err := h.svc.Backlinks(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if backlinks == nil {
		writeError(w, http.StatusNotFound, errors.New("note not found"))
		return
	}
	writeJSON(w, http.StatusOK, backlinks)
}

func (h *NoteHandler) exportAgent(w http.ResponseWriter, r *http.Request) {
	n, err := h.svc.Get(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if n == nil {
		writeError(w, http.StatusNotFound, nil)
		return
	}
	md, err := h.svc.ExportAgentMarkdown(r.Context(), n)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(md))
}

func (h *NoteHandler) semanticSearch(w http.ResponseWriter, r *http.Request) {
	if h.rag == nil {
		writeError(w, http.StatusServiceUnavailable, fmt.Errorf("semantic search not configured (set OPENAI_API_KEY)"))
		return
	}
	var body struct {
		Q    string `json:"q"`
		TopK int    `json:"top_k"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Q == "" {
		writeError(w, http.StatusBadRequest, fmt.Errorf("q is required"))
		return
	}
	if body.TopK <= 0 || body.TopK > 50 {
		body.TopK = 5
	}
	results, err := h.rag.SemanticSearch(r.Context(), body.Q, body.TopK)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, results)
}

func (h *NoteHandler) clip(w http.ResponseWriter, r *http.Request) {
	if h.clipSvc == nil {
		// Like the RAG nil pattern: the route exists, the feature is not
		// wired. writeJSON because writeError hides messages at 500+.
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "clip not configured"})
		return
	}
	var body struct {
		URL      string  `json:"url"`
		FolderID *string `json:"folder_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.URL == "" {
		writeError(w, http.StatusBadRequest, errors.New("url is required"))
		return
	}
	n, err := h.clipSvc.Clip(r.Context(), appnote.ClipInput{URL: body.URL, FolderID: body.FolderID})
	if err != nil {
		classifyClipError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, n)
}

// classifyClipError maps a ClipService error onto its HTTP response, checking
// the branches in order. The 409/502/422 bodies are fixed literals, bounded
// by construction: the raw chain carries upstream detail (hostile page text,
// transport messages) that must never reach the client at those statuses.
func classifyClipError(w http.ResponseWriter, err error) {
	// Already clipped: a conflict that points the caller at the existing
	// note instead of a generic error.
	var dup *appnote.ErrDuplicateClip
	if errors.As(err, &dup) {
		writeJSON(w, http.StatusConflict, map[string]string{
			"error":       "already clipped",
			"existing_id": dup.NoteID,
		})
		return
	}
	// Request-shape failures: the service's URL guard, the real
	// extractor's URL guard (surfacing through the propagated chain),
	// and property validation errors. writeError passes the message
	// below 500, which is what these bounded messages are for.
	var valErr *note.ValidationError
	if errors.Is(err, appnote.ErrClipInvalidURL) ||
		errors.Is(err, external.ErrClipInvalidURL) ||
		errors.As(err, &valErr) {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	// Transport failures: unreachable, refused, or oversized upstream.
	// Fixed literal — writeError would collapse it to a generic 500-class
	// message, and the chain itself is not client-safe.
	if errors.Is(err, external.ErrClipFetch) {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "fetch failed"})
		return
	}
	// Extraction failures: the page came back but yielded no article.
	if errors.Is(err, external.ErrClipExtraction) {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "could not extract content"})
		return
	}
	// Everything else is a server-side fault: repo failures and the
	// like. writeError hides the message at 500.
	writeError(w, http.StatusInternalServerError, err)
}

func (h *NoteHandler) create(w http.ResponseWriter, r *http.Request) {
	var n note.Note
	if err := json.NewDecoder(r.Body).Decode(&n); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if err := normalizeClientID(&n.ID); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if err := h.svc.Create(r.Context(), &n); err != nil {
		var valErr *note.ValidationError
		if errors.As(err, &valErr) {
			writeError(w, http.StatusBadRequest, valErr)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if h.rag != nil {
		// Detach from request context so indexing isn't cancelled when the handler returns.
		go h.rag.IndexNote(context.WithoutCancel(r.Context()), &n)
	}
	writeJSON(w, http.StatusCreated, n)
}

func (h *NoteHandler) update(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	existing, err := h.svc.Get(r.Context(), id)
	if err != nil || existing == nil {
		writeError(w, http.StatusNotFound, nil)
		return
	}
	if !checkPrecondition(w, r, existing.UpdatedAt, existing) {
		return
	}
	// Properties are managed by PUT /notes/{id}/properties, not by this
	// endpoint. Preserve the stored set so decoding the body cannot echo
	// unpersisted values back to the client. Clear the field first: the JSON
	// decoder reuses an existing slice's backing array in place, which would
	// otherwise mutate storedProps too.
	storedProps := existing.Properties
	existing.Properties = nil
	if err := json.NewDecoder(r.Body).Decode(existing); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	existing.ID = id
	existing.Properties = storedProps
	if err := h.svc.Update(r.Context(), existing); err != nil {
		var valErr *note.ValidationError
		if errors.As(err, &valErr) {
			writeError(w, http.StatusBadRequest, valErr)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if h.rag != nil {
		go h.rag.IndexNote(context.WithoutCancel(r.Context()), existing)
	}
	writeJSON(w, http.StatusOK, existing)
}

func (h *NoteHandler) getProperties(w http.ResponseWriter, r *http.Request) {
	n, err := h.svc.Get(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if n == nil {
		writeError(w, http.StatusNotFound, nil)
		return
	}
	props := n.Properties
	if props == nil {
		props = []note.Property{}
	}
	writeJSON(w, http.StatusOK, props)
}

func (h *NoteHandler) putProperties(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	existing, err := h.svc.Get(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if existing == nil {
		writeError(w, http.StatusNotFound, nil)
		return
	}
	if !checkPrecondition(w, r, existing.UpdatedAt, existing) {
		return
	}

	var raw struct {
		Properties json.RawMessage `json:"properties"`
	}
	if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if len(raw.Properties) == 0 {
		writeError(w, http.StatusBadRequest, errors.New("properties is required"))
		return
	}

	var parsed *[]note.Property
	if err := json.Unmarshal(raw.Properties, &parsed); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	if parsed == nil {
		writeError(w, http.StatusBadRequest, errors.New("properties must be an array"))
		return
	}

	props, err := h.svc.SetProperties(r.Context(), id, *parsed)
	if err != nil {
		var valErr *note.ValidationError
		if errors.As(err, &valErr) {
			writeError(w, http.StatusBadRequest, valErr)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if props == nil {
		writeError(w, http.StatusNotFound, nil)
		return
	}
	writeJSON(w, http.StatusOK, props)
}

func (h *NoteHandler) delete(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Delete(r.Context(), chi.URLParam(r, "id")); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
