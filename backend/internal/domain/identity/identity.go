// Package identity carries the authenticated caller through the request
// context.
//
// Contract: a context WITHOUT a User means "system mode" (boot backfill, the
// recurring-task scheduler, unit tests) and repositories apply no owner
// filter. Every HTTP request goes through the global auth middleware, which
// always attaches an identity, so no HTTP path can reach a repository in
// system mode. Handlers must never strip the identity from the context.
package identity

import "context"

// User is the authenticated caller of a request.
type User struct {
	ID      string
	IsAdmin bool
	// Legacy marks the static HUBE_API_TOKEN credential, which acts as the
	// bootstrap admin for single-token self-hosting.
	Legacy bool
}

type contextKey struct{}

func WithUser(ctx context.Context, u User) context.Context {
	return context.WithValue(ctx, contextKey{}, u)
}

func UserFrom(ctx context.Context) (User, bool) {
	u, ok := ctx.Value(contextKey{}).(User)
	return u, ok
}

// ID returns the caller's user id, or "" in system mode.
func ID(ctx context.Context) string {
	u, _ := UserFrom(ctx)
	return u.ID
}
