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
