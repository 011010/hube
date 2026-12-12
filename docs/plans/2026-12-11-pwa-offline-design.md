# PWA Offline Design

Date: 2026-12-11
Status: Implemented on `feat/pwa-offline`

## Overview

hube is a self-hosted personal hub that today requires the server for everything:
no manifest, no service worker, no cached data, and every write goes straight to
the API. The goal is a fully offline-capable PWA: installable, opens without the
network, shows the last known data, accepts writes offline, and replays them
exactly once when connectivity returns, with visible conflict resolution.

This covers the PWA roadmap item only. Multi-user and shared workspaces are the
next independent project and are out of scope here.

## Goals

1. Installable on desktop and mobile (manifest, icons, display mode).
2. The app shell loads offline and a new build updates without a hard refresh.
3. Read data survives offline: the last successful query results render offline.
4. Writes work offline (create, update, delete) for every CRUD entity and are
   replayed exactly once on reconnect.
5. Replays are idempotent end to end: a lost response never duplicates an entity
   or double-applies an edit.
6. Concurrent server edits are detected and resolved by the user, never
   silently overwritten.
7. The existing online behavior, the CLI, and the single-token mode stay intact.

## Non-Goals

- Multi-user, accounts, or ownership boundaries (next project).
- Push notifications (depends on this service worker; separate roadmap item).
- Real-time collaboration, CRDTs, or multi-device merge semantics.
- Offline writes to settings (a stale copy can clobber configuration).
- Offline AI chat, email digest, web clip, or finance/cards summaries: they need
  the server or a streaming response.
- Background Sync waking a closed app. Replay runs while the app is open;
  a service-worker sync can be layered on later without changing the queue.

## Anti-Goals

- Losing an edit because a replay failed silently.
- Creating duplicate notes or tasks after a retry.
- Showing "saved" while the write only exists in a queue that later fails.
- Replaying a months-old queue without telling the user.

## Constraints

- Go 1.26, Chi, SQLite (`sqlx` + `modernc.org/sqlite`); React 19, TanStack
  Query v5, axios, Vite.
- No changes to existing entity tables. New state goes in new tables.
- Backward compatible API: the CLI and `curl` keep working without new headers.
- The API token stays a bearer token in `localStorage`; offline start must work
  with a stored token.
- The repo convention for design docs is `docs/plans/`.

## Approaches

1. **Service worker + Background Sync replaying raw HTTP.** Pros: replay even
   with the app closed. Cons: no optimistic UI reconciliation, conflicts are
   invisible, hard to test, and the queue is opaque to the user.
2. **App-level persisted mutation queue + TanStack Query persistence
   (chosen).** The app already renders optimistically; the queue can pause,
   retry, inspect, and surface conflicts, and it is testable in jsdom. The
   service worker handles only the shell, precache, and update prompt.
3. **Local-first sync engine (PowerSync/Electric/Replicache-style).** Proper
   sync, but requires sync endpoints, change logs, and server infra that is
   disproportionate for a single SQLite instance.

Approach 2 wins because the conflict and idempotency requirements are UI
requirements, and only the app can own them.

## Architecture

### 1. App shell (PWA)

- `vite-plugin-pwa` with `strategies: 'generateSW'`, `registerType: 'prompt'`.
- Workbox precaches the built assets and serves `/index.html` for navigation
  fallback, with `/api/` denied so API calls are never cached by the SW.
  Runtime caching for `/api` is intentionally absent: the data layer
  (IndexedDB query cache) is the single source of truth for offline data.
- Manifest: `name: hube`, `short_name: hube`, `start_url: /`,
  `display: standalone`, `theme_color`, `background_color`, 192/512 icons plus
  a maskable icon.
- Icons are generated once from `frontend/public/favicon.svg` with
  `@vite-pwa/assets-generator` (dev dependency) into `frontend/public`.
- `index.html` gains `theme-color` and `apple-touch-icon`; the plugin injects
  the manifest link.
- Update prompt: a `PwaUpdatePrompt` component using
  `virtual:pwa-register/react` (`useRegisterSW`) shows "New version available"
  with Reload / Later, and checks for updates on `visibilitychange`.
- Tauri: registration is skipped when `__TAURI_INTERNALS__` is present, since
  the desktop shell loads local assets and does not need a service worker.

### 2. Offline reads

- `PersistQueryClientProvider` (`@tanstack/react-query-persist-client`) with an
  IndexedDB-backed async storage (a small wrapper over IndexedDB; `idb-keyval`
  is acceptable).
- `maxAge`: 7 days; `buster`: the app build version; `gcTime >= maxAge`.
- Only successful queries are dehydrated. The bearer token is not part of the
  cache (it lives in `localStorage`).
- Queries use `networkMode: 'offlineFirst'` so cached data renders immediately
  when offline instead of waiting for a network timeout.

### 3. Mutation queue

IndexedDB key `hube-offline-queue` holds a FIFO array of entries:

```ts
interface QueuedMutation {
  id: string            // UUID; also the Idempotency-Key
  createdAt: string
  method: 'POST' | 'PUT' | 'DELETE'
  url: string           // e.g. /notes/<id>
  body?: unknown
  entityId: string
  entityKey: unknown[]  // ['notes'] and ['note', id] invalidated on ack
  baseUpdatedAt?: string
  attempts: number
  state: 'pending' | 'conflict' | 'failed'
  conflict?: unknown    // server copy from a 409
  lastError?: string
}
```

Capture rules:

- Every write goes through one wrapper used by the CRUD hooks and the
  hand-written hooks. It assigns the queue id first, tries the request, and on a
  network error enqueues the entry and applies the optimistic cache update.
  Because the id exists before the first attempt, a retry after an ambiguous
  failure is safe.
- Coalescing, only for entries with `attempts == 0`: a new PUT for the same
  entity replaces the body of the pending PUT; a PUT after a pending POST merges
  into the POST body; a DELETE drops a pending POST/PUT for that entity (it
  never existed server-side). `baseUpdatedAt` keeps the earliest base.
- After a successful replay, the next pending entry for the same entity
  refreshes `baseUpdatedAt` from the response.

Replay rules:

- Triggers: queue load at startup, the `online` event, and after each ack.
- Sequential FIFO. Stops on a network error or a conflict; skips `failed`.
  Later entries for a conflicted entity wait.
- Every attempt (first try or replay) sends `Idempotency-Key: <id>`.
- 2xx: remove the entry, `setQueryData` with the response, invalidate the list
  keys. A POST response replaces the optimistic entity (same id, see below).
- 409: `state = 'conflict'`, store the server copy, stop that entity.
- 4xx validation: `state = 'failed'`, keep the error, offer discard/edit.
- 401: stop replaying and keep the queue; never clear it.
- Queue entries older than 7 days are not replayed silently: they are marked
  `failed` with a "stale change" message.

Client-generated ids for offline creates:

- An offline create gets `crypto.randomUUID()` as its id.
- The backend `Create` methods use the provided id when present
  (`if n.ID == "" { n.ID = uuid.NewString() }`) and reject a non-UUID id with
  400. This makes a replayed POST deterministic on top of the idempotency key.

### 4. Idempotency

Client:

- One UUID per user action, persisted with the queue entry, reused for every
  retry. A new key is created only for a genuinely new action.

Server (middleware on mutating `/api/v1` routes):

- Applies only when the `Idempotency-Key` header is present, so the CLI and
  `curl` are unaffected. `/ai/chat` is excluded (streaming SSE cannot be
  buffered).
- New migration `015_idempotency_keys.sql`:

```sql
CREATE TABLE idempotency_keys (
  key        TEXT PRIMARY KEY,
  method     TEXT NOT NULL,
  path       TEXT NOT NULL,
  status     INTEGER NOT NULL DEFAULT 0,
  response   TEXT NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_idempotency_keys_created_at ON idempotency_keys(created_at);
```

- Flow: a stored row for the key returns the stored status and body with
  `Idempotent-Replayed: true`. A row for a different method/path returns 422
  (key reuse). Otherwise reserve with `INSERT OR IGNORE`; a reservation still at
  `status = 0` means another request is in flight → 409 `{ "error": "in progress" }`.
  Execute the handler with a capturing `ResponseWriter`, then store the status
  and body. On panic, delete the reservation so a retry is possible.
- Responses are entity JSON and small; the body is stored up to 1 MB. A larger
  body is not stored: the reservation is deleted and the response is passed
  through unchanged, so a retry re-executes (acceptable for non-entity
  endpoints).
- Rows older than 7 days are purged at boot and hourly.

Exactly-once effect: the entry is removed only after an ack. If the process dies
between the server commit and the local removal, the replay hits the stored
response, the client treats it as success, and removes the entry. The server
never executes the same key twice.

### 5. Conflict detection and resolution

- PUT handlers accept an optional `X-Expected-Updated-At: <RFC3339Nano>` header.
  When present and the stored `updated_at` differs (compared with
  `time.Time.Equal`), the handler returns 409 with
  `{ "error": "conflict", "current": <entity> }`.
- Applied to every `PUT /{id}` handler (tasks, notes, events, apps, projects,
  wishlist, diagrams, folders) and to `PUT /notes/{id}/properties`, which also
  touches the note's `updated_at`.
- The client sends the `updated_at` of the last server-known copy, never the
  optimistic one.
- DELETE sends no precondition: it wins, and 404 counts as success (idempotent).
- UI:
  - Editor: a conflict banner showing the server version, with **Keep mine**
    (requeue with `baseUpdatedAt = server.updated_at`) and **Use server**
    (drop the entry, `setQueryData` with the server copy).
  - Global "Pending changes" drawer: list of queued entries, with conflict and
    failed states, Retry, and Discard.
  - Status badge: `Offline · N pending`, `Syncing…`, `N conflicts`.

### 6. Auth offline

- `AuthContext` already trusts a stored token, so an offline start reaches the app.
- The 401 interceptor keeps clearing the token only on a real 401 response;
  network errors and offline states never log the user out.
- Logging in with a new token still requires the server (documented in the gate).

## Failure and edge cases

| Case | Behavior |
|---|---|
| Response lost after the server committed | Replay with the same key returns the stored response; no duplicate |
| App killed mid-replay | Queue is persisted; restart replays the same keys |
| Server edited the same entity meanwhile | 409 → conflict UI, user decides |
| Entity deleted server-side while a PUT is queued | 404 → entry marked failed, user can discard |
| Token expired | 401 → replay stops, queue kept, user re-authenticates |
| Queue older than 7 days | Marked failed as stale, never replayed silently |
| Two tabs replaying | The queue is locked with a `navigator.locks` lock per tab; the loser waits |
| Offline create then delete before sync | The POST and its PUTs are dropped; nothing is sent |
| Disk quota exceeded on IndexedDB | Queue write fails loudly; the mutation is not reported as saved |

## Testing

Backend:

- Idempotency middleware: first request executes, replay returns the stored
  response without executing (count side effects), different path → 422,
  in-flight reservation → 409, no header → passthrough, `/ai/chat` excluded,
  TTL purge.
- Precondition helper: matching version passes, mismatch → 409 with the current
  entity, absent header passes, per-resource coverage.
- Create with a client id: accepted, empty id still generates one, invalid id →
  400.

Frontend (vitest + jsdom):

- Queue: enqueue, coalescing rules, FIFO replay, ack removal, conflict stop,
  failed entries, persistence across remount (fake IndexedDB).
- Replay with a simulated 409 and with a lost response (server stores the key).
- Conflict banner actions.
- Manifest/registration config is extracted into plain modules and asserted
  (the SW itself is not executed in jsdom).

Manual E2E (documented checklist): DevTools offline mode with `pnpm dev`,
reconnect, restart mid-replay, concurrent edit from `curl`.

## Acceptance criteria

1. Lighthouse reports the app as installable, and it installs on desktop and a phone.
2. With the API down, the app opens, shows cached data, and prompts when a new build exists.
3. Offline create/edit/delete on notes and tasks appear instantly, and the pending count is accurate.
4. On reconnect the queue drains in order, with no duplicate entities and refreshed caches.
5. Killing the app mid-replay and restarting produces no duplicates.
6. A concurrent server edit yields the conflict UI; both choices end in a consistent state.
7. Being offline never logs the user out; a real 401 does.
8. `go test ./...`, `go vet ./...`, and `pnpm run build` pass, and the CLI keeps working.

## Phases

1. Shell: manifest, icons, service worker, update prompt, Tauri guard.
2. Read persistence and the offline indicator.
3. Backend: idempotency middleware, client ids, version precondition.
4. Queue, replay, and create reconciliation.
5. Conflict UI and the pending-changes drawer.
6. Docs and roadmap update.

## Left to the builder

- Exact IndexedDB wrapper and storage key names.
- Icon colors and the manifest theme values taken from the current CSS palette.
- The visual design of the update prompt, conflict banner, and drawer (reuse
  existing atoms and molecules).
- The precise TanStack Query options per hook.
