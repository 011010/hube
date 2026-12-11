# hube Roadmap

Status: 2026-12-07. This file is the durable copy of the open work for hube.
The live instance's `todo` and `in_progress` tasks are the source of truth;
this document adds the technical context and acceptance criteria that do not
fit in a task title.

## Pending

### Push notifications

**Status:** todo · **Priority:** low

No Web Push/VAPID code or subscription storage exists. The scheduler already
supports recurring tasks and events.

Next: add a VAPID key setting, subscription endpoints, a `push_subscriptions`
table, and scheduler hooks for due tasks and upcoming events. Depends on the
PWA service worker.

Acceptance: a subscribed browser receives a notification for a task due today;
unsubscribing stops it.

### Multi-user and shared workspaces

**Status:** todo · **Priority:** low

Auth is a single `HUBE_API_TOKEN`; there is no users table and no ownership
column.

Next: design accounts, sessions, and a workspace/owner boundary across notes,
tasks, projects, events, folders, wishlist, diagrams, and settings.

Acceptance: two users cannot read or mutate each other's data; the existing
single-token mode remains available for self-hosting.

### AI task breakdown

**Status:** todo · **Priority:** low

`POST /ai/chat` exposes `create_task` and `update_task`, but the task domain has
no parent/subtask relationship and tool writes run without a confirmation step.

Next: add a parent relationship (or a checklist model), then a
propose-before-write flow that turns a task into estimated subtasks with
priority and due date.

Acceptance: a proposal is shown for review, and only confirmed subtasks are
persisted with a parent relationship.

### Calendar sync (iCal / Google)

**Status:** todo · **Priority:** medium

Event CRUD and the calendar UI exist, and the full ZIP export (`GET /export`)
already writes an `events.ics`, but there is no standalone feed or sync.

Next: ship a read-only calendar feed (dedicated `.ics` endpoint or
subscription URL) first, then decide on one-way or two-way Google sync.

Acceptance: the exported `.ics` imports cleanly into Google Calendar and Apple
Calendar; recurrence and time zones survive the round trip.

## Closed recently

- **PWA and offline** — installable shell with an update prompt, a persisted
  query cache for offline reads, a persisted mutation queue that replays with
  idempotency keys and version preconditions, and a pending-changes drawer with
  conflict resolution. Shipped on `feat/pwa-offline` in `8c6cdf5` through
  `e4f4a3b` (no PR yet). Verified live: the service worker serves the shell with
  the server down, cached notes render offline, offline edits queue with the
  pending badge, reconnect replays exactly once, a concurrent edit is detected
  as a conflict and Keep mine resolves it, killing the API does not log the user
  out, and the update prompt loads the new build. Still unverified (manual only):
  the browser install prompt UI, killing the app mid-replay, and offline
  create-then-delete (covered by unit tests).
- **Legacy Markdown backfill** — notes with empty `blocks` are converted from
  `content` at startup; `content` and `updated_at` stay untouched. Shipped in
  `ac1a106` (`6881251` adds the repository support).
- **Wikilinks and backlinks** — PR #13 (`1f6fb81`, 2026-11-28); the live
  `GET /api/v1/notes/{id}/backlinks` returns 200.
- **Typed note properties** — PR #9.
- **Saved note views** — PR #10.
- **Web clip** — PR #11; the converter fallback was fixed in PR #12.
- **Automated deploy** — `.github/workflows/deploy.yml` builds the images and
  deploys to the VPS on every push to `main`.

## Working agreement

- Update the live task first; update this file in the same change when the
  context or acceptance criteria change.
- Do not add target dates unless they are real commitments.
- Keep one task per shippable slice, and close it only when the deployed
  behavior matches the acceptance criteria.
