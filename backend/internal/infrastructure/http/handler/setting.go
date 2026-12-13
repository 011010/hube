package handler

import (
	"encoding/json"
	"errors"
	"net/http"

	appsetting "github.com/husari/hube/internal/application/setting"
	"github.com/husari/hube/internal/infrastructure/http/middleware"
)

type SettingHandler struct{ svc *appsetting.Service }

func NewSettingHandler(svc *appsetting.Service) *SettingHandler { return &SettingHandler{svc: svc} }

// settingsResponse is the masked settings shape returned by GET and PUT.
// Integration API keys are write-only: the response only reports whether a
// non-empty key is stored, never the key value.
type settingsResponse struct {
	General      generalSettings             `json:"general"`
	Integrations integrationSettingsResponse `json:"integrations"`
}

type generalSettings struct {
	DisplayName     string `json:"display_name"`
	ViewPreferences string `json:"view_preferences,omitempty"`
	NotesViews      string `json:"notes_views,omitempty"`
}

type integrationSettingsResponse struct {
	MonkeyAPIURL     string `json:"monkeyapi_url"`
	MonkeyAPIKeySet  bool   `json:"monkeyapi_key_set"`
	MonkeyAPIEnabled bool   `json:"monkeyapi_enabled"`
	PayPingaURL      string `json:"paypinga_url"`
	PayPingaKeySet   bool   `json:"paypinga_key_set"`
	PayPingaEnabled  bool   `json:"paypinga_enabled"`
}

// settingsRequest is the accepted PUT shape. Keys are optional: an empty key
// value means "leave the stored key unchanged".
type settingsRequest struct {
	General      generalSettings            `json:"general"`
	Integrations integrationSettingsRequest `json:"integrations"`
}

type integrationSettingsRequest struct {
	MonkeyAPIURL string `json:"monkeyapi_url"`
	MonkeyAPIKey string `json:"monkeyapi_key"`
	PayPingaURL  string `json:"paypinga_url"`
	PayPingaKey  string `json:"paypinga_key"`
}

func (h *SettingHandler) Get(w http.ResponseWriter, r *http.Request) {
	id := middleware.FromContext(r.Context())
	if id == nil {
		writeError(w, http.StatusUnauthorized, nil)
		return
	}
	all, err := h.svc.GetAll(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	prefs, err := h.svc.GetUserAll(r.Context(), id.UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	// Preferences are per user; the admin's fall back to the global values so
	// settings saved before accounts existed stay visible.
	pick := func(key string) string {
		if v := prefs[key]; v != "" {
			return v
		}
		if id.IsAdmin {
			return all[key]
		}
		return ""
	}
	// Integrations are admin-only: a member never sees the URLs or whether
	// keys are configured.
	integrations := integrationSettingsResponse{}
	if id.IsAdmin {
		monkeyURL := all["integration.monkeyapi_url"]
		payURL := all["integration.paypinga_url"]
		// GetAll masks sensitive values with a non-empty sentinel, so a
		// non-empty value here means a key is stored.
		integrations = integrationSettingsResponse{
			MonkeyAPIURL:     monkeyURL,
			MonkeyAPIKeySet:  all["integration.monkeyapi_key"] != "",
			MonkeyAPIEnabled: monkeyURL != "",
			PayPingaURL:      payURL,
			PayPingaKeySet:   all["integration.paypinga_key"] != "",
			PayPingaEnabled:  payURL != "",
		}
	}
	writeJSON(w, http.StatusOK, settingsResponse{
		General: generalSettings{
			DisplayName:     pick("general.display_name"),
			ViewPreferences: pick("general.view_preferences"),
			NotesViews:      pick("general.notes_views"),
		},
		Integrations: integrations,
	})
}

func (h *SettingHandler) Put(w http.ResponseWriter, r *http.Request) {
	id := middleware.FromContext(r.Context())
	if id == nil {
		writeError(w, http.StatusUnauthorized, nil)
		return
	}
	var payload settingsRequest
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	ctx := r.Context()

	// General settings are the caller's own preferences.
	for k, v := range map[string]string{
		"general.display_name":     payload.General.DisplayName,
		"general.view_preferences": payload.General.ViewPreferences,
		"general.notes_views":      payload.General.NotesViews,
	} {
		if err := h.svc.SetUser(ctx, id.UserID, k, v); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
	}

	// Integrations are global and admin-only.
	i := payload.Integrations
	wantsIntegration := i.MonkeyAPIURL != "" || i.MonkeyAPIKey != "" ||
		i.PayPingaURL != "" || i.PayPingaKey != ""
	if !id.IsAdmin {
		if wantsIntegration {
			writeError(w, http.StatusForbidden, errors.New("admin access required"))
			return
		}
		h.Get(w, r)
		return
	}
	pairs := map[string]string{
		"integration.monkeyapi_url": i.MonkeyAPIURL,
		"integration.paypinga_url":  i.PayPingaURL,
	}
	// API keys are write-only: only overwrite the stored key when the incoming
	// value is non-empty (empty string = "leave unchanged").
	if i.MonkeyAPIKey != "" {
		pairs["integration.monkeyapi_key"] = i.MonkeyAPIKey
	}
	if i.PayPingaKey != "" {
		pairs["integration.paypinga_key"] = i.PayPingaKey
	}
	for k, v := range pairs {
		if err := h.svc.Set(ctx, k, v); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
	}
	h.Get(w, r)
}
