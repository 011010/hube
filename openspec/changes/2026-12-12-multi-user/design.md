# Multi-user design

Date: 2026-12-12
Status: Proposal

## Overview

Today the API is protected by one shared bearer token (`HUBE_API_TOKEN`) and
every table is global. This design adds accounts and per-user ownership while
keeping the single-token deployment working, because self-hosting with one
token is a supported mode and the CLI depends on it.

Decisions already taken with the maintainer:

- Login with username/password and sessions (not per-user static tokens).
- Strict per-user isolation (no shared workspaces in this slice).
- Opaque bearer session token in `localStorage` (keeps PWA offline, replay and
  the CLI working without a cookie/session rethink).
- Integrations are admin-only and global; UI preferences are per-user.

## Goals

1. A user can register/log in and receive a revocable session.
2. Every entity read and write is scoped to the caller; a user cannot see or
   mutate another user's data, even with a guessed id.
3. The legacy `HUBE_API_TOKEN` keeps working as an admin credential.
4. Existing data survives the migration and is owned by the bootstrap admin.
5. The frontend gates on login, the CLI can log in, and offline state does not
   leak between users on the same device.

## Non-Goals

- Shared workspaces with multiple members and roles per workspace.
- Password reset by email, 2FA, OAuth/SSO.
- Per-user settings for integration keys.

## Data model

New tables (migration `016_users.sql`):

```sql
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL
);
```

Session tokens are random 32-byte values returned to the client once. The
server stores only their SHA-256 hash, so a database leak does not leak live
sessions. The token format is `hube_<hex>`; the legacy API token has no such
prefix.

Ownership (migration `017_user_ownership.sql`): add
`user_id TEXT REFERENCES users(id) ON DELETE CASCADE` to `tasks`, `events`,
`apps`, `notes`, `folders`, `projects`, `wishlist_items`, `diagrams`,
`note_properties` is covered through `notes`, and to `settings` (see below).
Backfill existing rows to the bootstrap admin id and add an index per table
(`idx_<table>_user_id`).

Per-user settings: the global `settings` table stays for admin/integration
values (the existing `integration.*` keys). UI preferences move to a new
`user_settings (user_id, key, value, PRIMARY KEY (user_id, key))` table rather
than mixing scopes in one table.

## Authentication flow

- `POST /api/v1/auth/register` `{username, password}`: creates a member user
  and a session. Allowed only while `users` has at most the bootstrap admin
  (open self-registration on a private hub); once a non-admin registers, admins
  manage accounts. Configurable with `HUBE_ALLOW_REGISTRATION`.
- `POST /api/v1/auth/login` `{username, password}`: verifies the bcrypt hash
  and returns `{token, user}`.
- `POST /api/v1/auth/logout`: deletes the caller's session.
- `GET /api/v1/auth/me`: returns the current user.

Middleware resolves the bearer credential in this order: a `hube_` token
hashes to a live session row; otherwise a constant-time comparison against
`HUBE_API_TOKEN` authenticates the legacy admin. The resolved identity
(`userID`, `isAdmin`, `legacy`) goes into the request context, and handlers
read it from there. An unknown or expired session is a 401, and the legacy
token is an admin with a fixed synthetic user id when no users exist.

Password hashing uses PBKDF2-HMAC-SHA256 from the Go 1.26 standard library
(`crypto/pbkdf2`), encoded as `pbkdf2_sha256$<iterations>$<salt>$<hash>`, so no
new dependency is added. Session tokens are 32 random bytes (`hube_` prefix).

## Repository scoping

Each repository reads the owner from the request context through a small
`identity` package in the domain layer:

```go
type User struct{ ID string; IsAdmin bool; Legacy bool }
func WithUser(ctx context.Context, u User) context.Context
func UserFrom(ctx context.Context) (User, bool)
```

The auth middleware attaches the identity; repositories add `AND user_id = ?`
to every read/update/delete and write `user_id` on create. The rationale for
the context instead of an explicit argument on every method: the identity is
request-scoped, so it belongs in the context; services and handlers keep their
signatures, and the isolation rule lives in one layer (SQL) where it can be
tested per entity.

A context without identity is *system mode* (boot backfill, the recurring-task
scheduler, unit tests) and applies no filter. In production every request goes
through the global Auth middleware, so no HTTP path can reach a repository
without an identity. This contract is documented on the identity package.

Domain entities gain a `UserID string \`db:"user_id" json:"-"\`` field: it is
never sent to clients, so ownership cannot be reassigned through the API.

The task scheduler and recurring tasks iterate all users' tasks; it is a
system component and is not scoped.

## HTTP layer

- Handlers pull the user from the context (`userFrom(r)`) and pass it to the
  service.
- `GET /api/v1/users`, `POST /users`, `PUT /users/{id}`, `DELETE /users/{id}`
  are admin-only (never delete the last admin, never delete yourself).
- Idempotency keys become per-user: the key is scoped by user id in the
  lookup/insert (`idempotency_keys` gains `user_id`), so two users replaying
  the same client-generated key cannot see each other's response.
- Backups and `/export` stay admin-only (they dump the whole database).
- Finance/cards/AI/email endpoints use the global integration settings and
  remain available to any authenticated user.

## Frontend

- `AuthContext` gains `user` and `loginWithCredentials`; the token stays in
  `localStorage` under the existing key, so `api.ts` and the replay loop are
  unchanged.
- `AuthGate` shows a username/password form with a "use access token" fallback.
- On logout, clear the query cache and the IndexedDB persisted cache (already
  done) and the offline mutation queue, so the next user does not see or replay
  the previous user's writes.
- Settings page: integration fields render only for admins; preferences are
  per-user.

## Migration and compatibility

`016` creates the tables; `017` adds columns, backfills to the bootstrap admin
and creates indexes. When `HUBE_ADMIN_USER`/`HUBE_ADMIN_PASSWORD` are set and
`users` is empty, the API creates that admin at startup and adopts the existing
unowned rows. Without those variables the first account registered in the UI
becomes the admin. Existing deployments keep all data and keep authenticating
with `HUBE_API_TOKEN` (as admin) without any manual step.

## Testing

Backend only (strict TDD, `go test ./...`): middleware tests for session and
legacy tokens, repository tests proving a second user's rows are invisible,
handler tests for 401/403 on cross-user ids, auth endpoint tests, and a
migration test that backfills existing rows. The frontend has vitest for
`.dom.test.tsx` files; add one for the login gate and for clearing the queue
on logout.
