# Multi-user and shared workspaces

## Why

hube authenticates with a single shared `HUBE_API_TOKEN`: anyone holding it can
read and mutate every note, task, project, event, folder, wishlist item,
diagram and setting. There is no users table, no ownership column, and no way
to revoke one person's access without rotating the token for everyone. The
roadmap has tracked this as *Multi-user and shared workspaces* with the
acceptance criteria "two users cannot read or mutate each other's data; the
existing single-token mode remains available for self-hosting".

## What changes

- Add real accounts: a `users` table with username, bcrypt password hash and an
  admin flag.
- Add opaque session tokens (`sessions` table) issued by
  `POST /api/v1/auth/login` and revoked by `POST /api/v1/auth/logout`, sent as
  the same `Authorization: Bearer` header the API already reads.
- Keep `HUBE_API_TOKEN` working as a legacy admin credential, so CLI, curl and
  existing deployments keep running unchanged.
- Make every resource repo user-scoped: a request only ever sees or mutates
  rows owned by the authenticated user.
- Split settings: integration secrets stay global and admin-only; UI
  preferences become per-user.
- Add a login screen to the frontend (username/password) while keeping the
  token gate available, and scope the offline cache and mutation queue to the
  logged-in user.
- Bootstrap: the first user is created on first boot (from
  `HUBE_ADMIN_USER`/`HUBE_ADMIN_PASSWORD` when set, otherwise the first
  successful registration), and existing data is assigned to that admin.

## Scope

In scope: accounts, sessions, ownership on all existing entities, admin-only
integrations, per-user preferences, frontend login, user management endpoints
for admins, CLI support for username/password login.

Out of scope: shared workspaces with multiple members (roadmap item stays
partially open), roles beyond admin/member, password reset by email,
OAuth/SSO, per-user database files, real-time collaboration.
