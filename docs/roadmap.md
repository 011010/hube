# hube Roadmap

Status: 2026-12-07. This file is the durable copy of the open work for hube.
The live instance's `todo` and `in_progress` tasks are the source of truth;
this document adds the technical context and acceptance criteria that do not
fit in a task title.

## Pending

### Notes: migrate legacy Markdown to blocks

**Status:** todo · **Priority:** medium

Legacy notes predate the block editor: `blocks` is empty and `content` holds
raw Markdown. The editor already wraps that text into paragraphs (`textToBlocks`
in `frontend/src/utils/blocks.ts`), so notes are not blank, but the Markdown
markers render literally — `#`, `**`, and fences included. Example:
"Welcome to Notes".

Next: convert legacy `content` with `note.MarkdownToBlocks`
(`backend/internal/application/note/markdown.go`, already the converter behind
web clip) when a note with empty `blocks` is opened or saved. Persist the result
in `blocks` and keep the raw `content` as a fallback. Extend the converter for
any legacy syntax that appears in real notes.

Acceptance: a legacy note renders as headings, bold text, lists, and code
blocks without losing content; exporting it still returns the original text.

### PWA: manifest and service worker

**Status:** todo · **Priority:** medium

`frontend/public` has no `manifest.json`, `index.html` has no manifest or
theme-color links, and there is no service worker. The responsive layout is
already done.

Next: add `vite-plugin-pwa` (or a hand-written service worker), icons, an
offline app shell, and install metadata.

Acceptance: installable on desktop and mobile, the cached shell loads offline,
and a new build updates without a hard refresh.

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
