# PWA Offline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make hube an installable PWA that opens offline, shows cached data, queues writes offline, and replays them exactly once with conflict resolution.

**Architecture:** A Workbox service worker handles only the shell and updates. TanStack Query persists successful reads to IndexedDB. A persisted FIFO mutation queue captures writes, coalesces them per entity, and replays them with an `Idempotency-Key`. The backend adds an idempotency table and middleware, accepts client-generated ids on create, and honors an optional `X-Expected-Updated-At` precondition that yields 409 conflicts.

**Tech Stack:** Go 1.26, Chi, SQLite (`sqlx`, `modernc.org/sqlite`), React 19, TanStack Query v5, axios, Vite 8, `vite-plugin-pwa`, Vitest + jsdom + `fake-indexeddb`.

**Spec:** `docs/plans/2026-12-11-pwa-offline-design.md`

## Global Constraints

- No changes to existing entity tables; new state goes in new tables.
- Backward compatible API: no new header is required, the CLI and `curl` keep working.
- The bearer token stays in `localStorage`; offline start must work with a stored token.
- `/ai/chat` is excluded from idempotency capture (streaming SSE).
- DELETE has no precondition and 404 counts as success.
- Settings are never queued offline.
- Every write attempt sends `Idempotency-Key: <queue entry id>`; retries reuse the same key.
- Service worker registration is skipped in Tauri (`__TAURI_INTERNALS__`).
- Conventional commits only; no AI attribution.
- Before each task is done: `cd backend && go test ./...` and, when frontend files changed, `cd frontend && pnpm run build && pnpm test`.

## Review Focus

- **Whitespace/empty bodies:** a queued PUT with `{}` must not erase fields (the server merges, so verify the merge still holds through replay).
- **Lost response:** the server committed but the client never saw the 2xx; the replay must not duplicate or double-apply.
- **Stale queue:** an entry older than 7 days must never replay silently.
- **Two tabs:** concurrent replays must not send the same entry twice.
- **401 offline:** a missing network must not clear the token or drop the queue.
- **Create then delete offline:** nothing may be sent for an entity that never reached the server.
- **Disk quota:** a failed IndexedDB write must not be reported as saved.

---

### Task 1: PWA shell, manifest, icons, update prompt

**Files:**
- Modify: `frontend/package.json`
- Modify: `frontend/vite.config.ts`
- Create: `frontend/src/pwa/manifest.ts`
- Create: `frontend/src/pwa/register.ts`
- Create: `frontend/src/components/molecules/PwaUpdatePrompt.tsx`
- Modify: `frontend/index.html`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/pwa/manifest.test.ts`
- Test: `frontend/src/pwa/register.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `const pwaManifest: ManifestOptions` (plain object, exported so it can be tested)
  - `function shouldRegisterServiceWorker(env?: { tauri?: boolean }): boolean`
  - `function registerPwa(): void`

- [ ] **Step 1: Write the failing tests**

`frontend/src/pwa/manifest.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { pwaManifest } from './manifest'

describe('pwaManifest', () => {
  it('is installable metadata for hube', () => {
    expect(pwaManifest.name).toBe('hube')
    expect(pwaManifest.short_name).toBe('hube')
    expect(pwaManifest.start_url).toBe('/')
    expect(pwaManifest.display).toBe('standalone')
    expect(pwaManifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(pwaManifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('ships 192/512 icons plus a maskable icon', () => {
    const icons = pwaManifest.icons ?? []
    expect(icons.some(i => i.sizes === '192x192')).toBe(true)
    expect(icons.some(i => i.sizes === '512x512')).toBe(true)
    expect(icons.some(i => i.purpose === 'maskable')).toBe(true)
  })
})
```

`frontend/src/pwa/register.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { shouldRegisterServiceWorker } from './register'

describe('shouldRegisterServiceWorker', () => {
  it('registers in a normal browser', () => {
    expect(shouldRegisterServiceWorker({ tauri: false })).toBe(true)
  })

  it('skips the Tauri desktop shell', () => {
    expect(shouldRegisterServiceWorker({ tauri: true })).toBe(false)
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/pwa`

Expected: FAIL to resolve `./manifest` and `./register`.

- [ ] **Step 3: Add the dependencies**

Run: `cd frontend && pnpm add -D vite-plugin-pwa @vite-pwa/assets-generator`

`vite-plugin-pwa` bundles `workbox-build`; the runtime register helpers come from `virtual:pwa-register/react`.

- [ ] **Step 4: Implement the manifest and registration modules**

`frontend/src/pwa/manifest.ts` exports `pwaManifest` with:
`name: 'hube'`, `short_name: 'hube'`, `description`, `start_url: '/'`,
`display: 'standalone'`, `theme_color` and `background_color` taken from the
dark surface palette in `frontend/src/index.css` (`#0a0a0a`-style base and
`#18181b`-style elevated), `orientation: 'portrait-primary'`, and icons
`pwa-192x192.png`, `pwa-512x512.png`, `maskable-icon-512x512.png`,
`apple-touch-icon-180x180.png`. Use `import type { ManifestOptions } from 'vite-plugin-pwa'`.

`frontend/src/pwa/register.ts`:

```ts
export function shouldRegisterServiceWorker(env: { tauri?: boolean } = {
  tauri: '__TAURI_INTERNALS__' in window,
}): boolean {
  return !env.tauri
}

export function registerPwa(): void {
  if (shouldRegisterServiceWorker()) {
    import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
  }
}
```

Call `registerPwa()` from `frontend/src/main.tsx` after mounting.

- [ ] **Step 5: Configure the plugin and generate icons**

In `frontend/vite.config.ts`:

```ts
import { VitePWA } from 'vite-plugin-pwa'
import { pwaManifest } from './src/pwa/manifest'

// inside defineConfig({ plugins: [...] })
VitePWA({
  registerType: 'prompt',
  injectRegister: false,
  manifest: pwaManifest,
  workbox: {
    navigateFallback: '/index.html',
    navigateFallbackDenylist: [/^\/api\//],
    globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
  },
})
```

Generate the icon set once from the favicon:

```bash
cd frontend && pnpm exec pwa-assets-generator --preset minimal-2023 public/favicon.svg
```

Move the generated files into `frontend/public/` with the names used by the manifest. Add to `frontend/index.html` the `theme-color` meta and the apple touch icon link. Add `/// <reference types="vite-plugin-pwa/client" />` to `frontend/src/vite-env.d.ts` so the virtual modules type-check.

- [ ] **Step 6: Add the update prompt**

`frontend/src/components/molecules/PwaUpdatePrompt.tsx` uses
`useRegisterSW` from `virtual:pwa-register/react`:

```tsx
const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW()
if (!needRefresh) return null
// render a fixed bottom toast: "New version available" + Reload / Later buttons
```

Mount it in `AppContent` next to the routes. Also call `updateServiceWorker(false)`-style update checks on `visibilitychange` via the returned `updateSW` when available.

- [ ] **Step 7: Run the tests and the build**

Run: `cd frontend && pnpm test && pnpm run build`

Expected: tests pass; `frontend/dist/sw.js` and `frontend/dist/manifest.webmanifest` exist (`ls frontend/dist`).

- [ ] **Step 8: Commit**

```bash
git add frontend/package.json frontend/pnpm-lock.yaml frontend/vite.config.ts frontend/index.html \
  frontend/src/pwa frontend/src/components/molecules/PwaUpdatePrompt.tsx frontend/src/main.tsx frontend/src/App.tsx \
  frontend/public
git commit -m "feat(pwa): add installable shell with update prompt"
```

---

### Task 2: Offline read persistence and connectivity indicator

**Files:**
- Modify: `frontend/package.json`
- Create: `frontend/src/offline/storage.ts`
- Create: `frontend/src/offline/queryPersist.ts`
- Create: `frontend/src/components/molecules/OfflineIndicator.tsx`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/src/offline/storage.test.ts`
- Test: `frontend/src/offline/queryPersist.test.ts`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `interface AsyncStorage { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; removeItem(key: string): Promise<void> }`
  - `const idbStorage: AsyncStorage`
  - `function createQueryPersister(): Persister`
  - `function shouldDehydrateQuery(query: Query): boolean`
  - `function useOnlineStatus(): boolean` (exported from `OfflineIndicator.tsx`)

- [ ] **Step 1: Write the failing tests**

`frontend/src/offline/storage.test.ts` (add `fake-indexeddb` as a dev dependency and `import 'fake-indexeddb/auto'` at the top):

```ts
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { idbStorage } from './storage'

describe('idbStorage', () => {
  it('round-trips a value', async () => {
    await idbStorage.setItem('k', 'v')
    expect(await idbStorage.getItem('k')).toBe('v')
  })

  it('returns null for a missing key', async () => {
    expect(await idbStorage.getItem('missing')).toBeNull()
  })

  it('removes a value', async () => {
    await idbStorage.setItem('k2', 'v')
    await idbStorage.removeItem('k2')
    expect(await idbStorage.getItem('k2')).toBeNull()
  })
})
```

`frontend/src/offline/queryPersist.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { shouldDehydrateQuery } from './queryPersist'
import type { Query } from '@tanstack/react-query'

function queryWith(state: { status: string; data?: unknown }): Query {
  return { state: { ...state }, queryKey: ['notes'] } as unknown as Query
}

describe('shouldDehydrateQuery', () => {
  it('persists successful queries', () => {
    expect(shouldDehydrateQuery(queryWith({ status: 'success', data: [] }))).toBe(true)
  })

  it('skips pending and error queries', () => {
    expect(shouldDehydrateQuery(queryWith({ status: 'pending' }))).toBe(false)
    expect(shouldDehydrateQuery(queryWith({ status: 'error' }))).toBe(false)
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/offline`

Expected: FAIL to resolve `./storage` and `./queryPersist`.

- [ ] **Step 3: Add dependencies**

Run: `cd frontend && pnpm add @tanstack/react-query-persist-client @tanstack/query-async-storage-persister && pnpm add -D fake-indexeddb`

- [ ] **Step 4: Implement the storage wrapper**

`frontend/src/offline/storage.ts` opens database `hube-offline` (version 1)
with object store `kv` and implements `AsyncStorage` over IndexedDB with small
promise wrappers. A write failure rejects (never resolves silently).

- [ ] **Step 5: Implement the persister and indicator**

`frontend/src/offline/queryPersist.ts`:

```ts
export const QUERY_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000
export const PERSIST_KEY = 'hube-query-cache'

export function shouldDehydrateQuery(query: Query): boolean {
  return query.state.status === 'success'
}

export function createQueryPersister(): Persister {
  return createAsyncStoragePersister({
    storage: idbStorage,
    key: PERSIST_KEY,
    throttleTime: 1000,
  })
}
```

`OfflineIndicator.tsx` listens to `window` `online`/`offline` events (exported as `useOnlineStatus`) and renders a slim banner `"Offline · changes are saved locally"` only when offline.

- [ ] **Step 6: Wire persistence into App**

Replace `QueryClientProvider` with `PersistQueryClientProvider` using
`persistOptions: { persister: createQueryPersister(), maxAge: QUERY_CACHE_MAX_AGE, buster: APP_VERSION, dehydrateOptions: { shouldDehydrateQuery } }`.
Set the `QueryClient` defaults to `networkMode: 'offlineFirst'` and `gcTime: QUERY_CACHE_MAX_AGE`.
Define `APP_VERSION` in a new `frontend/src/pwa/version.ts` as `import.meta.env.VITE_APP_VERSION ?? 'dev'` (Task 1 does not add it).
Render `<OfflineIndicator />` inside `AppContent`.

- [ ] **Step 7: Run the tests and the build**

Run: `cd frontend && pnpm test && pnpm run build`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add frontend/package.json frontend/pnpm-lock.yaml frontend/src/offline frontend/src/components/molecules/OfflineIndicator.tsx frontend/src/App.tsx
git commit -m "feat(pwa): persist query cache for offline reads"
```

---

### Task 3: Backend idempotency middleware

**Files:**
- Create: `backend/internal/infrastructure/sqlite/migrations/015_idempotency_keys.sql`
- Modify: `backend/internal/infrastructure/sqlite/db.go`
- Create: `backend/internal/infrastructure/http/middleware/idempotency.go`
- Create: `backend/internal/infrastructure/http/middleware/idempotency_test.go`
- Modify: `backend/internal/infrastructure/http/server.go`
- Modify: `backend/cmd/api/main.go`

**Interfaces:**
- Consumes: `sqlite.Open`, `middleware.Auth`.
- Produces:
  - `func Idempotency(db *sqlx.DB) func(http.Handler) http.Handler`
  - `func RunIdempotencyPurge(ctx context.Context, db *sqlx.DB)`
  - `const IdempotencyKeyHeader = "Idempotency-Key"`

- [ ] **Step 1: Write the failing tests**

`idempotency_test.go` uses an in-memory SQLite with `RunMigrations`, a counting handler, and `httptest`:

```go
func TestIdempotency_ReplaysStoredResponse(t *testing.T) {
	// handler increments a counter and writes 201 {"id":"n1"}
	// first request with Idempotency-Key: k1 -> 201, counter 1
	// replay same key -> 201, same body, counter still 1, header Idempotent-Replayed: true
}

func TestIdempotency_SameKeyDifferentPath(t *testing.T) {
	// first POST /a with k1, then POST /b with k1 -> 422
}

func TestIdempotency_NoHeaderPassesThrough(t *testing.T) {
	// two requests without the header -> counter 2
}

func TestIdempotency_InFlightReservation(t *testing.T) {
	// insert a row (k1, POST, /a, status 0) directly, request with k1 -> 409
}

func TestIdempotency_PanicClearsReservation(t *testing.T) {
	// handler panics inside Recoverer; after recovery no row remains for k1
}

func TestIdempotency_ExcludedPath(t *testing.T) {
	// /ai/chat with a key is not captured: counter increments twice
}

func TestRunIdempotencyPurge(t *testing.T) {
	// insert a row with created_at 8 days ago and one fresh; purge removes only the old one
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./internal/infrastructure/http/middleware/ -run TestIdempotency -v`

Expected: FAIL with `undefined: Idempotency`.

- [ ] **Step 3: Add the migration**

`015_idempotency_keys.sql` exactly as in the design (table plus the `created_at` index). Embed and register it in `db.go` after `014_note_links_target_index`.

- [ ] **Step 4: Implement the middleware**

In `idempotency.go`:

- Skip when the header is absent, when the method is `GET`/`HEAD`/`OPTIONS`, or when the path is `/api/v1/ai/chat`.
- Lookup: a row with the same key and the same method+path returns its stored status and body with `Idempotent-Replayed: true`; a different method/path returns 422 `{"error":"idempotency key reused with a different request"}`.
- Reserve with `INSERT OR IGNORE`; if the row exists with `status = 0` return 409 `{"error":"in progress"}`.
- Execute the next handler with a `captureWriter` that implements `http.Flusher`, remembers the status (default 200) and copies the body into a bounded buffer (1 MB).
- After the handler: if the body fit, `UPDATE` status and response; otherwise `DELETE` the reservation and pass the response through.
- A deferred check deletes the reservation if the handler panicked or did not complete.
- Store the body as TEXT; a binary body is not expected on mutating JSON endpoints.

`RunIdempotencyPurge` deletes `created_at < datetime('now', '-7 days')` every hour until the context is cancelled, and once immediately.

- [ ] **Step 5: Wire it**

`NewRouter` gains `idem func(http.Handler) http.Handler` or the DB, and applies it after `middleware.Auth(apiToken)`. In `main.go`, create it from `db` and start `go middleware.RunIdempotencyPurge(ctx, db)`.

- [ ] **Step 6: Run the tests**

Run: `cd backend && go test ./... && go vet ./...`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/internal/infrastructure/sqlite/migrations/015_idempotency_keys.sql \
  backend/internal/infrastructure/sqlite/db.go \
  backend/internal/infrastructure/http/middleware/idempotency.go \
  backend/internal/infrastructure/http/middleware/idempotency_test.go \
  backend/internal/infrastructure/http/server.go backend/cmd/api/main.go
git commit -m "feat(api): add idempotency key middleware"
```

---

### Task 4: Client-generated ids on create

**Files:**
- Modify: `backend/internal/infrastructure/http/handler/helpers.go`
- Modify: every create handler: `task.go`, `note.go`, `event.go`, `app.go`, `project.go`, `wishlist.go`, `diagram.go`, `folder.go`
- Modify: the eight `Create` methods in `backend/internal/infrastructure/sqlite/*_repo.go`
- Test: `backend/internal/infrastructure/http/handler/task_test.go` (one representative end-to-end case)
- Test: `backend/internal/infrastructure/sqlite/task_repo_test.go` (or the existing repo test file)

**Interfaces:**
- Consumes: the existing create handlers and repositories.
- Produces: `func normalizeClientID(id *string) error` in the handler package; repositories keep the given id when present.

- [ ] **Step 1: Write the failing tests**

Handler test:

```go
func TestTask_CreateAcceptsClientGeneratedID(t *testing.T) {
	// POST {"id":"<uuid>","title":"offline note"} -> 201, body id == the uuid
}

func TestTask_CreateRejectsMalformedID(t *testing.T) {
	// POST {"id":"not-a-uuid","title":"x"} -> 400
}
```

Repository test:

```go
func TestTaskRepo_CreateKeepsClientID(t *testing.T) {
	// Create(&note.Note{ID: "…uuid…"}) -> stored id equals it
	// Create(&note.Note{}) -> id is generated and non-empty
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./internal/infrastructure/http/handler -run TestTask_CreateAcceptsClientGeneratedID -v`

Expected: FAIL because the stored id differs from the request id.

- [ ] **Step 3: Implement**

`helpers.go`:

```go
// normalizeClientID validates an optional client-generated id. Empty means
// "let the repository generate one"; anything else must be a UUID.
func normalizeClientID(id *string) error {
	if *id == "" {
		return nil
	}
	if _, err := uuid.Parse(*id); err != nil {
		return fmt.Errorf("id must be a UUID")
	}
	return nil
}
```

Each create handler calls it after decoding and answers 400 on error. Each repo `Create` starts with:

```go
if n.ID == "" {
	n.ID = uuid.NewString()
}
```

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./... && go vet ./...`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/infrastructure/http/handler backend/internal/infrastructure/sqlite
git commit -m "feat(api): accept client-generated ids on create"
```

---

### Task 5: Version precondition on updates

**Files:**
- Modify: `backend/internal/infrastructure/http/handler/helpers.go`
- Modify: the eight `PUT /{id}` handlers and `note.go` `putProperties`
- Test: `backend/internal/infrastructure/http/handler/note_test.go`
- Test: `backend/internal/infrastructure/http/handler/task_test.go`

**Interfaces:**
- Consumes: `writeJSON`, `writeError`, existing `Get` services.
- Produces: `func checkPrecondition(w http.ResponseWriter, r *http.Request, updatedAt time.Time, current any) bool` (true = continue).

- [ ] **Step 1: Write the failing tests**

```go
func TestNote_UpdateRejectsStaleBaseVersion(t *testing.T) {
	// create note; PUT with X-Expected-Updated-At: <stored updated_at> -> 200
	// PUT again with the OLD header value -> 409, body {"error":"conflict","current":{…}}
}

func TestNote_UpdateWithoutPreconditionStillWorks(t *testing.T) {
	// PUT without the header -> 200 (backward compatible)
}

func TestNote_UpdateMalformedPrecondition(t *testing.T) {
	// X-Expected-Updated-At: "yesterday" -> 400
}

func TestNote_PropertiesRejectsStaleBaseVersion(t *testing.T) {
	// PUT /notes/{id}/properties with a stale header -> 409 with the current note
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && go test ./internal/infrastructure/http/handler -run TestNote_UpdateRejectsStaleBaseVersion -v`

Expected: FAIL because the stale PUT returns 200.

- [ ] **Step 3: Implement the helper**

```go
// checkPrecondition enforces the optional X-Expected-Updated-At header. It
// returns true when the caller may continue. A malformed header is a 400; a
// stale version writes 409 with the current entity and returns false.
func checkPrecondition(w http.ResponseWriter, r *http.Request, updatedAt time.Time, current any) bool {
	raw := r.Header.Get("X-Expected-Updated-At")
	if raw == "" {
		return true
	}
	expected, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid X-Expected-Updated-At"))
		return false
	}
	if !updatedAt.Equal(expected) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "conflict", "current": current})
		return false
	}
	return true
}
```

Every PUT handler already loads `existing`; call
`if !checkPrecondition(w, r, existing.UpdatedAt, existing) { return }` right after the 404 check.
For `putProperties`, load the note with `h.svc.Get` first, 404 if missing, check the precondition, then call `SetProperties`.

- [ ] **Step 4: Run the tests**

Run: `cd backend && go test ./... && go vet ./...`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/infrastructure/http/handler
git commit -m "feat(api): detect stale updates with a version precondition"
```

---

### Task 6: Frontend request layer for offline

**Files:**
- Modify: `frontend/src/services/api.ts`
- Create: `frontend/src/offline/net.ts`
- Test: `frontend/src/offline/net.test.ts`

**Interfaces:**
- Consumes: axios instance `http`.
- Produces:
  - `function isNetworkError(err: unknown): boolean`
  - `function useOnlineStatus(): boolean` (moved or re-exported from the indicator)
  - `function idempotencyHeaders(key: string, baseUpdatedAt?: string): Record<string, string>`

- [ ] **Step 1: Write the failing tests**

```ts
describe('isNetworkError', () => {
  it('is true for an axios error without a response', () => {
    expect(isNetworkError({ isAxiosError: true, response: undefined })).toBe(true)
  })
  it('is false for an HTTP error response', () => {
    expect(isNetworkError({ isAxiosError: true, response: { status: 409 } })).toBe(false)
  })
  it('is false for a plain error', () => {
    expect(isNetworkError(new Error('boom'))).toBe(false)
  })
})

describe('idempotencyHeaders', () => {
  it('sends the key and an optional base version', () => {
    expect(idempotencyHeaders('k1', '2026-12-11T10:00:00.123Z')).toEqual({
      'Idempotency-Key': 'k1',
      'X-Expected-Updated-At': '2026-12-11T10:00:00.123Z',
    })
    expect(idempotencyHeaders('k1')).toEqual({ 'Idempotency-Key': 'k1' })
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/offline/net`

Expected: FAIL to resolve `./net`.

- [ ] **Step 3: Implement**

- `isNetworkError` checks `axios.isAxiosError(err) && !err.response` (also true when `navigator.onLine` is false and the request was short-circuited).
- `idempotencyHeaders` builds the header object above.
- In `api.ts`, keep the 401 interceptor clearing the token only on a real 401 response; add a comment and a test that a network error leaves `localStorage` untouched (mock the handler, call `http.get` against an adapter that rejects without a response).
- Export `TOKEN_KEY` unchanged.

- [ ] **Step 4: Run the tests**

Run: `cd frontend && pnpm test && pnpm run build`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/services/api.ts frontend/src/offline/net.ts frontend/src/offline/net.test.ts
git commit -m "feat(pwa): add offline-aware request helpers"
```

---

### Task 7: Persisted mutation queue with coalescing

**Files:**
- Create: `frontend/src/offline/queue.ts`
- Test: `frontend/src/offline/queue.test.ts`

**Interfaces:**
- Consumes: `idbStorage` from Task 2.
- Produces:
  - `interface QueueEntry { id: string; createdAt: string; method: 'POST'|'PUT'|'DELETE'; url: string; body?: unknown; entityId: string; entityKeys: unknown[][]; baseUpdatedAt?: string; attempts: number; state: 'pending'|'conflict'|'failed'; conflict?: unknown; lastError?: string }`
  - `interface NewMutation { id?: string; method; url; body?; entityId; entityKeys; baseUpdatedAt? }`
  - `async function enqueueMutation(m: NewMutation): Promise<QueueEntry>` (`id` defaults to `crypto.randomUUID()`; callers pass it when they already used it as the idempotency key)
  - `async function getQueue(): Promise<QueueEntry[]>`
  - `async function updateEntry(id: string, patch: Partial<QueueEntry>): Promise<void>`
  - `async function removeEntry(id: string): Promise<void>`
  - `function subscribeQueue(listener: (entries: QueueEntry[]) => void): () => void`
  - `const QUEUE_KEY = 'hube-offline-queue'`

- [ ] **Step 1: Write the failing tests**

Using `fake-indexeddb/auto`, cover:

```ts
it('persists an entry and reloads it', ...)          // enqueue -> getQueue after resetting the module cache
it('coalesces a pending PUT for the same entity', ...)  // latest body wins, earliest baseUpdatedAt kept, one entry
it('merges a PUT into a pending POST for the same entity', ...)
it('drops a pending POST and PUT when DELETE is enqueued', ...) // nothing for that entity remains
it('does not coalesce entries that were already attempted', ...) // attempts > 0 -> new entry after it
it('notifies subscribers', ...)
it('rejects when the storage write fails', ...)                  // mock idbStorage.setItem to reject; enqueue must reject
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/offline/queue`

Expected: FAIL to resolve `./queue`.

- [ ] **Step 3: Implement**

- Entries are stored as a JSON array under `QUEUE_KEY` in `idbStorage`; every mutation of the queue is read-modify-write with a module-level promise chain to serialize concurrent callers.
- `enqueueMutation` creates `id: crypto.randomUUID()`, `createdAt: new Date().toISOString()`, `attempts: 0`, `state: 'pending'`, then applies the coalescing rules from the design (only over `attempts === 0` entries of the same `entityId`):
  - PUT over PUT: replace body, keep the earliest `baseUpdatedAt`, keep the id.
  - PUT over POST: merge the body into the POST body.
  - DELETE: remove the entity's pending POST/PUT, then append the DELETE (unless the entity never had an acked POST).
- `subscribeQueue` keeps a `Set` of listeners notified after every write.
- A storage write failure rejects; callers must not mark the mutation as saved.

- [ ] **Step 4: Run the tests**

Run: `cd frontend && pnpm vitest run src/offline/queue`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/offline/queue.ts frontend/src/offline/queue.test.ts
git commit -m "feat(pwa): add persisted mutation queue"
```

---

### Task 8: Replay engine

**Files:**
- Create: `frontend/src/offline/replay.ts`
- Test: `frontend/src/offline/replay.test.ts`

**Interfaces:**
- Consumes: queue functions from Task 7, `isNetworkError` from Task 6.
- Produces:
  - `interface ReplayDeps { send: (entry: QueueEntry) => Promise<{ status: number; data?: unknown }>; onAck: (entry: QueueEntry, response: { status: number; data?: unknown }) => void; now?: () => Date }`
  - `async function replayQueue(deps: ReplayDeps): Promise<{ drained: boolean; stoppedBy?: 'network' | 'conflict' }>`
  - `const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000`
  - `function startReplayLoop(deps: ReplayDeps): () => void` (subscribes to `online` and queue changes, serialized with `navigator.locks.request('hube-offline-replay', …)` when available)

- [ ] **Step 1: Write the failing tests**

Inject `send` and a fake clock:

```ts
it('drains FIFO and calls onAck per entry', ...)
it('stops on a network error and keeps the remaining entries', ...)
it('marks a 409 entry as conflict and skips later entries of the same entity', ...)
it('marks a 4xx validation error as failed and continues with other entities', ...)
it('never replays an entry older than 7 days and marks it failed', ...)
it('treats a 404 DELETE as success', ...)
it('sends the stored body verbatim so server-side merge semantics are unchanged', ...)
it('does not send the same entry twice when two replays overlap', ...)  // serialized queue; jsdom has no navigator.locks, so stub it
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/offline/replay`

Expected: FAIL to resolve `./replay`.

- [ ] **Step 3: Implement**

- `replayQueue` snapshots the queue, iterates in order, and tracks a blocked set of `entityId`s.
- For each pending entry: if stale → `updateEntry(id, { state: 'failed', lastError: 'stale change' })`; if blocked → skip; otherwise `attempts++`, call `send`:
  - 2xx → `onAck(entry, res)` then `removeEntry`.
  - 409 on a DELETE → treat as success.
  - 409 with `{ error: 'in progress' }` (the idempotency reservation is still open) → transient: stop the replay, leave the entry pending, do not mark a conflict.
  - 409 otherwise → `updateEntry(id, { state: 'conflict', conflict: res.data?.current })`, block the entity, and report `stoppedBy: 'conflict'` when any conflict was recorded; other entities continue.
  - 401 → stop immediately and keep everything.
  - network error → stop, `stoppedBy = 'network'`.
  - other 4xx/5xx → `updateEntry(id, { state: 'failed', lastError })` and continue.
- After each ack, refresh `baseUpdatedAt` of the next pending entry for that entity from `response.data.updated_at` when present.
- `startReplayLoop` runs at most one replay at a time (module-level promise + `navigator.locks`), triggers on startup, `online`, and queue changes, and returns a stop function.

- [ ] **Step 4: Run the tests**

Run: `cd frontend && pnpm vitest run src/offline/replay`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/offline/replay.ts frontend/src/offline/replay.test.ts
git commit -m "feat(pwa): replay the offline queue with conflict stopping"
```

---

### Task 9: Wire the queue into mutations

**Files:**
- Create: `frontend/src/offline/useOfflineAction.ts`
- Create: `frontend/src/offline/useOfflineAction.test.tsx`
- Modify: `frontend/src/hooks/createCrudHooks.ts`
- Modify: `frontend/src/hooks/useNotes.ts`, `useTasks.ts`, `useEvents.ts`, `useApps.ts`, `useProjects.ts`, `useWishlist.ts`, `useDiagrams.ts`
- Modify: `frontend/src/App.tsx` (mount `startReplayLoop` with the query client)

**Interfaces:**
- Consumes: queue, replay, `idempotencyHeaders`, `isNetworkError`.
- Produces:
  - `interface OfflineAction<V, R> { method: 'POST'|'PUT'|'DELETE'; url: (v: V) => string; body?: (v: V) => unknown; entityId?: (v: V) => string; entityKeys: (v: V, entityId: string) => unknown[][]; itemKey?: (v: V, entityId: string) => unknown[]; optimistic: (v: V, entityId: string) => R; baseUpdatedAt?: (v: V) => string | undefined }`
    (`entityId` is required for PUT/DELETE; for POST the wrapper generates `entityId = crypto.randomUUID()` and the optimistic value must carry it, so offline creates are stable) 
  - `function useOfflineAction<V, R>(action: OfflineAction<V, R>): UseMutationResult<R, Error, V>`

- [ ] **Step 1: Write the failing tests**

```tsx
it('sends the request first with an idempotency key', ...)          // mock http, assert headers
it('enqueues and resolves optimistically on a network error', ...)   // mock http rejects without response
it('sets the entity cache optimistically and invalidates after the ack', ...)
it('does not enqueue on a validation error', ...)                     // 400 -> rejects
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/offline/useOfflineAction`

Expected: FAIL to resolve `./useOfflineAction`.

- [ ] **Step 3: Implement**

- `useOfflineAction` wraps `useMutation`:
  - `mutationFn`: generate `entityId` (from `action.entityId(v)` or `crypto.randomUUID()` for POST), create the queue id (`crypto.randomUUID()`), try `http.request({ method, url: url(v), data: body?.(v), headers: idempotencyHeaders(id, baseUpdatedAt?.(v)) })`; on success remove any entry with that id and return `response.data`; on a network error call `enqueueMutation({ id, method, url, body, entityId, entityKeys: entityKeys(v, entityId), baseUpdatedAt })` and return `action.optimistic(v, entityId)`.
  - `onMutate`: when `itemKey` is defined, `setQueryData(itemKey(v, entityId), optimistic)`; return the previous value for rollback on server errors.
  - `onError`: do not invalidate on network errors (the optimistic state stands); roll back and invalidate on server errors.
  - `onSettled`: do not invalidate the list keys here — the ack in the replay loop invalidates `entityKeys`, so a refetch cannot clobber optimistic state before the server has the write.
- `createCrudHooks` uses `useOfflineAction` for create/update/delete, with `entityKeys` returning `[[queryKey]]` plus the item key when configured, and `itemKey` set when `options.itemQueryKey` exists. Hand-written hooks (`useNotes`, `useTasks`, `useEvents`, `useApps`, `useProjects`, `useWishlist`, `useDiagrams`, and the properties hook) use it too. `useSettings`, `useNoteViews`, `useViewPreference`, finance, and cards stay online-only.
- In `AppContent`, `useEffect(() => startReplayLoop({ send, onAck }), [queryClient])` where `send` calls `http.request` with the entry and its idempotency header, and `onAck` updates the entity cache and invalidates the list keys.

- [ ] **Step 4: Run the tests**

Run: `cd frontend && pnpm test && pnpm run build`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/offline frontend/src/hooks frontend/src/App.tsx
git commit -m "feat(pwa): route mutations through the offline queue"
```

---

### Task 10: Conflict and pending-changes UI

**Files:**
- Create: `frontend/src/components/organisms/PendingChangesDrawer.tsx`
- Create: `frontend/src/components/molecules/ConflictBanner.tsx`
- Create: `frontend/src/hooks/useOfflineQueue.ts`
- Modify: `frontend/src/components/organisms/NoteEditorPanel.tsx` (conflict banner)
- Modify: `frontend/src/components/organisms/Sidebar.tsx` (pending badge and drawer trigger)
- Test: `frontend/src/components/organisms/PendingChangesDrawer.test.tsx`
- Test: `frontend/src/components/molecules/ConflictBanner.test.tsx`

**Interfaces:**
- Consumes: `getQueue`, `subscribeQueue`, `updateEntry`, `removeEntry`, the query client.
- Produces:
  - `function useOfflineQueue(): { entries: QueueEntry[]; conflicts: QueueEntry[]; pendingCount: number }`
  - `<ConflictBanner entry serverCopy onKeepMine onUseServer />`
  - `<PendingChangesDrawer open onClose />`

- [ ] **Step 1: Write the failing tests**

```tsx
it('lists pending, conflicted, and failed entries with their state', ...)
it('retries a failed entry by resetting it to pending', ...)
it('discards an entry', ...)
it('conflict banner shows the two actions and calls them', ...)
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend && pnpm vitest run src/components -t "pending|conflict"`

Expected: FAIL to resolve the new modules.

- [ ] **Step 3: Implement**

- `useOfflineQueue` loads the queue, subscribes, and derives conflicts and counts.
- `ConflictBanner` shows "This note changed on the server", a short server-copy preview, and **Keep mine** (`updateEntry(id, { state:'pending', baseUpdatedAt: server.updated_at, conflict: undefined })`) / **Use server** (`removeEntry(id)`, `queryClient.setQueryData(key, server)`).
- `PendingChangesDrawer` is a right sheet listing entries with method, url, age, state, error, and Retry/Discard actions. Failed entries reset to pending on Retry.
- The sidebar shows a badge with the pending count and opens the drawer.
- `NoteEditorPanel` renders the banner for a conflicted entry whose `entityId` is the open note.
- Reuse existing atoms (`Button`, `Badge`, `IconButton`) and the sheet/modal pattern already in the codebase.

- [ ] **Step 4: Run the tests**

Run: `cd frontend && pnpm test && pnpm run build`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components frontend/src/hooks/useOfflineQueue.ts
git commit -m "feat(pwa): surface pending changes and conflicts"
```

---

### Task 11: Docs and roadmap

**Files:**
- Modify: `docs/roadmap.md`
- Modify: `frontend/src/pages/Docs/content.tsx`
- Modify: `README.md` (offline/PWA section)

**Interfaces:**
- Consumes: the shipped behavior.
- Produces: no code interface.

- [ ] **Step 1: Update the in-app docs**

Add a "PWA / Offline" subsection to the Docs page: install, offline reads, queued writes, the pending drawer, and how conflicts are resolved. Add `Idempotency-Key` and `X-Expected-Updated-At` to the API reference notes.

- [ ] **Step 2: Update the README**

Add a short "PWA and offline" section with the install steps, the offline behavior, and the conflict policy.

- [ ] **Step 3: Update the roadmap**

Move PWA out of `## Pending` into `## Closed recently` only after the manual E2E checklist passes; otherwise leave it and note the remaining work.

- [ ] **Step 4: Verify the build**

Run: `cd frontend && pnpm run build`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add README.md docs/roadmap.md frontend/src/pages/Docs/content.tsx
git commit -m "docs: document the offline PWA"
```

---

## Manual E2E Checklist

Run with `make dev` and DevTools:

- [ ] Install the app; open it with the API stopped: the shell loads and cached pages render.
- [ ] Edit a note offline: the change appears, the badge shows a pending count.
- [ ] Create a task offline, then delete it before reconnecting: nothing is sent.
- [ ] Reconnect: the queue drains in order; server data matches the UI; no duplicates.
- [ ] Kill the app during a replay and restart: no duplicates (idempotency).
- [ ] Edit the same note from `curl` while offline: on reconnect the conflict banner appears; both actions end consistent.
- [ ] Stop the API while the app is open: no logout; restore it: requests resume.
- [ ] Build a new version and reload: the update prompt appears; Reload gets the new build.

## Verification Checklist

- [ ] `cd backend && go test ./...` passes.
- [ ] `cd backend && go vet ./...` reports nothing.
- [ ] `cd frontend && pnpm test` passes.
- [ ] `cd frontend && pnpm run build` passes and emits `dist/sw.js` and `dist/manifest.webmanifest`.
- [ ] The Manual E2E Checklist passes.
- [ ] The CLI still works without the new headers.
