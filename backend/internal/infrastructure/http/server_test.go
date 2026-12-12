package http

import (
	"slices"
	"testing"
)

// TestCORSAllowsCustomRequestHeaders pins the headers the PWA sends on
// cross-origin writes. A header missing from the CORS allow list makes the
// browser preflight fail, so the offline replay never reaches the server and
// the queued write stays pending forever.
func TestCORSAllowsCustomRequestHeaders(t *testing.T) {
	for _, header := range []string{"Idempotency-Key", "X-Expected-Updated-At"} {
		if !slices.Contains(allowedHeaders, header) {
			t.Errorf("CORS AllowedHeaders is missing %q", header)
		}
	}
}

// TestCORSExposesReplayMarker pins the replay marker as readable by
// cross-origin clients; otherwise a replayed write looks like a fresh one.
func TestCORSExposesReplayMarker(t *testing.T) {
	if !slices.Contains(exposedHeaders, "Idempotent-Replayed") {
		t.Errorf("CORS ExposedHeaders is missing %q", "Idempotent-Replayed")
	}
}
