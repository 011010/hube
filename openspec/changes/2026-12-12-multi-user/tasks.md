# Multi-user implementation tasks

Each task is a shippable slice that keeps `go test ./...` green.

## 1. Accounts and sessions (backend)

- [x] 1.1 PBKDF2-HMAC-SHA256 password hasher (`crypto/pbkdf2`, stdlib) behind a small port.
- [x] 1.2 Migration `016_users.sql`: `users` and `sessions` tables.
- [x] 1.3 Domain `user` package: `User` entity (validation: username, password rules), `Session`, repository interfaces.
- [x] 1.4 SQLite `UserRepo` and `SessionRepo` (store only the SHA-256 hash of the session token).
- [x] 1.5 Application `user` service: Register, Login, Logout, Me, List/Update/Delete (admin), last-admin guards.
- [x] 1.6 HTTP auth endpoints: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`.
- [x] 1.7 Middleware: resolve `hube_` session tokens and the legacy `HUBE_API_TOKEN` (admin); put identity in the request context.
- [x] 1.8 Admin-only `/users` routes.
- [x] 1.9 Tests: password hashing, login/logout, expired/revoked session, legacy token, last-admin guards.

## 2. Ownership (backend)

- [x] 2.1 Migration `017_user_ownership.sql`: `user_id` on every owned table, backfill to the bootstrap admin, indexes.
- [x] 2.2 Add `UserID` to every domain entity (`json:"-"`).
- [x] 2.3 Scope every repository by owner (`FindAll`, `FindByID`, `FindByProject`, `Update`, `Delete`, ...).
- [x] 2.4 Thread the caller id through the application services.
- [x] 2.5 Handlers read the identity from the context and pass it down; cross-user ids return 404.
- [x] 2.6 Scope idempotency keys per user.
- [x] 2.7 Split settings: global `settings` (admin-only integration keys) and `user_settings` (preferences).
- [x] 2.8 Tests: second user cannot list/read/update/delete another user's rows; idempotency replay is per user.

## 3. Bootstrap and wiring

- [x] 3.1 Create the bootstrap admin on first boot (`HUBE_ADMIN_USER`/`HUBE_ADMIN_PASSWORD`, random logged password when unset).
- [x] 3.2 Wire everything in `cmd/api/main.go`; keep the scheduler system-wide.
- [x] 3.3 Migration test: an existing database is backfilled to the admin and keeps working with the legacy token.

## 4. Frontend

- [x] 4.1 `AuthContext`: store `user`, add `loginWithCredentials`, keep token login.
- [x] 4.2 `AuthGate`: username/password form with an access-token fallback.
- [x] 4.3 Logout also clears the offline mutation queue.
- [x] 4.4 Settings page: integration fields admin-only; preferences per user.
- [x] 4.5 Tests (vitest): login gate and queue clearing on logout.

## 5. CLI

- [x] 5.1 `hube login` (username/password) stores the session token for later commands (`HUBE_TOKEN` still wins).

## 6. Docs and verification

- [x] 6.1 Update README (auth section, env vars) and `docs/roadmap.md` (close or narrow the item).
- [x] 6.2 `go test ./...` in the Go Docker image; `tsc -b` + `eslint` for the frontend.

