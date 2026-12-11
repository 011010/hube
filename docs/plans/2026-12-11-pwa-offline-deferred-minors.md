# PWA Offline: Deferred Review Minors

Date: 2026-12-11
Status: Deferred. None of these blocked the merge of `feat/pwa-offline` per the
final whole-branch review, but several are cheap and worth taking first.

The final review's triage suggested taking these three first if effort is
available: `VITE_APP_VERSION` injection, the unhandled dynamic-import rejection
in `registerPwa`, and exposing `Idempotent-Replayed` through CORS.

## Highest value first

| Item | Where | Why | Effort |
|---|---|---|---|
| `VITE_APP_VERSION` is never injected, so the persisted-cache buster is always `'dev'` | `frontend/src/pwa/version.ts` | A new deploy restores up to 7-day-old dehydrated state | S |
| Unhandled rejection when the `virtual:pwa-register` import fails | `frontend/src/pwa/register.ts` | A failed chunk load becomes an unhandled promise rejection | S |
| `Idempotent-Replayed` is not in CORS `ExposedHeaders` | `backend/internal/infrastructure/http/server.go` | Cross-origin clients cannot read the replay marker | S |
| Logout clears the query cache but not the mutation queue | `frontend/src/contexts/AuthContext.tsx` | Queued note bodies would replay under the next token | S/M |
| Optimistic item cache is replaced, not merged, for partial updates | `frontend/src/offline/useOfflineAction.ts` (`seedCaches`) | A kanban move caches `{id, status}` and clobbers the project detail page | S |
| Cross-tab enqueue is not serialized without `navigator.locks` | `frontend/src/offline/queue.ts` | Two tabs can drop an entry in the read-modify-write | M |
| Crash-window create replay returns 500 instead of 409/200 | `backend/internal/infrastructure/http/...` create handlers | The entity exists; the entry shows failed and only Discard resolves it | M |
| `useClipNote` and `useSettings` mutations pause offline | `frontend/src/hooks/useNotes.ts`, `useSettings.ts` | No enqueue path; decide whether that is intended | S (decision) |
| The storage-failure alert latches for the session | `frontend/src/offline/queryPersist.ts` | Stays visible after recovery; queue-only read failures only log | S |

## Backend

- `captureWriter.Flush` does not mark the header as written (superfluous `WriteHeader` log) and has no `Unwrap()`.
- The 1 MB overflow branch is untested; replay forces `Content-Type: application/json`; `RowsAffected` errors are discarded.
- The insert-race fallback returns 409 when the reservation disappeared; a client disconnect can store a partial response.
- Non-canonical UUID forms are stored verbatim; the id-generation guard is duplicated between services and repos (`uuid.New().String` vs `uuid.NewString`); `normalizeClientID` uses `fmt.Errorf` without a directive.
- The zero-time short-circuit runs before header parsing, so a malformed header on apps returns 200.
- No dedicated precondition tests for event/project/wishlist/diagram; the folder conflict assertion is status-only; no test that 404 wins over a stale header.
- Check-then-update is not atomic: the 409 guarantee is best-effort, not compare-and-swap.
- `ClearInFlightIdempotencyKeys` assumes one API process per SQLite database.
- A replayed create with an existing id returns 500 (same crash window as above).

## Frontend: queue and replay

- A throwing subscriber rejects `enqueueMutation` after a successful write (a caller retry can duplicate the entry); a caller-supplied id is not deduped.
- `readQueue` does `JSON.parse` without a guard; `findLastIndex` contradicts the "keep the first id" ruling if the one-pending-PUT invariant breaks.
- Attempted-POST then DELETE is untested; concurrent-write serialization is untested.
- `stoppedBy` can be overwritten by a later stop; `drained: true` is returned even after an entry was marked failed; an unparseable `createdAt` is treated as not stale.
- No tests for `baseUpdatedAt` refresh after an ack or for 409 on DELETE success; a throwing `onAck` leaves the entry queued and it is resent.

## Frontend: hooks and UI

- `entityId` is optional for PUT/DELETE and silently generated when missing; a POST server error invalidates `['note','']`.
- `useSetNoteProperties` has no `itemKey`; the idempotency id lives in `mutationFn` (a future mutation retry would mint a new key); `isEntityList([])` is true.
- Conflict/server payloads are cast from `unknown` without validation; persistence promises are voided without a catch; the drawer clock never ticks; `preview(null)` renders "Server version: null".
- The conflict banner says "note" for every entity type; "Use server" does not refresh the list cache; "Keep mine" can set `baseUpdatedAt` to `undefined` for apps.
- `formatAge` renders `NaNd ago`; an empty-string base sends an empty version header (400).
- The drawer's escape/overlay scaffold duplicates `Modal`'s; `removeEntry` runs before the missing-serverCopy return.
- Keep mine, the sidebar trigger, and `formatAge` are untested; a 900 ms sleep slows the suite.
- Base resolution prefers the item cache even when the list copy is fresher: a false conflict (safe direction, no data loss).
- `mergeBody` is shallow: nested partial bodies would lose earlier keys (current bodies are flat).

## Shell and tooling

- Duplicate service-worker registration (`registerPwa` plus `useRegisterSW`).
- `pnpm-lock.yaml` re-resolution churn; `@tanstack/react-query` bumped 5.101.0 -> 5.108.7 for the persist-client peer.
- `shouldRegisterServiceWorker`'s default touches `window` without a guard.
- The update prompt's live region holds its buttons and has two dismiss controls.
- Storage tests do not exercise the write-failure rejection and share fake IndexedDB state; the isNetworkError tests use plain objects instead of `AxiosError`; there is no test that a real 401 clears the token.

## Docs

- README "each retry reuses its idempotency key" should be scoped to automatic replay (manual Retry re-keys).
- The header table does not document 400 for a malformed version header or 409 in-progress.
- The roadmap wording "manual only ... covered by unit tests" is self-contradictory.

## Not verified automatically (manual only)

- The browser install prompt UI.
- Killing the app exactly mid-replay.
- Offline create-then-delete (unit-covered).

## Out of scope, pre-existing

- The Dashboard crashes when finance is unconfigured: `FinanceWidgets` iterates
  undefined `transactions` from `{"configured": false}` and an ErrorBoundary
  replaces the main area. Not caused by the PWA work.
