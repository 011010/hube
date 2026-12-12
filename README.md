# hube

Personal self-hosted hub — notes, tasks, finance, projects, and an AI agent, all in one place.

## Stack

| Layer | Tech |
|---|---|
| Backend | Go 1.26, Chi, SQLite |
| Frontend | React 19, TypeScript, Vite, Tailwind |
| Desktop | Tauri 2.0 (WIP) |
| Infra | Docker, GitHub Actions, ghcr.io |

Architecture follows **Hexagonal/Clean**: `domain → application → infrastructure`. The HTTP layer and external clients live in `infrastructure`; business logic lives in `application`; models and repository interfaces live in `domain`.

## Project structure

```
hube/
├── backend/
│   ├── cmd/
│   │   ├── api/        # HTTP server entrypoint
│   │   └── cli/        # hube CLI
│   └── internal/
│       ├── domain/     # models + repository interfaces
│       ├── application/# use cases / services
│       └── infrastructure/
│           ├── http/   # Chi router + handlers
│           ├── sqlite/ # SQLite repositories
│           └── external/ # MoneyMonkey, PayPinga, Claude, OpenAI clients
├── frontend/           # React SPA (Vite + Tailwind)
│   └── src-tauri/      # Tauri 2.0 desktop shell (WIP)
├── tools/clip/         # Defuddle-based web clipper bundle
├── docs/               # Roadmap and design/plan documents
├── docker-compose.yml
└── Makefile
```

## Running locally

### Prerequisites

- Go 1.26+
- Node.js 22 + pnpm
- (Optional) Docker

### Dev mode

```bash
make dev          # starts API on :8080 + frontend on :5173 in parallel
make dev-api      # API only
make dev-ui       # frontend only
```

### Docker

```bash
cp .env.example .env   # fill in secrets
make docker-up         # starts api + web containers
make docker-down
```

The web container exposes port `80`. The API is internal (only accessible by the web container via Docker network).

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `HUBE_API_TOKEN` | — | **Required.** Bearer token the API requires on every request. The server refuses to start without it. Generate with `openssl rand -hex 32` |
| `PORT` | `8080` | API listen port |
| `DB_PATH` | `./hube.db` | SQLite database path |
| `HUBE_DOMAIN` | — | Public domain added to the CORS allowlist (`https://` and `http://`) |
| `BACKUP_DIR` | `./backups` | Directory for automatic backups |
| `BACKUP_RETAIN` | `7` | Number of backup files to keep |

Optional integrations:

| Variable | Description |
|---|---|
| `ANTHROPIC_API_KEY` | Anthropic API key (AI Playground) |
| `OPENAI_API_KEY` | API key for an OpenAI-compatible provider |
| `OPENAI_BASE_URL` | OpenAI-compatible base URL (Ollama, OpenRouter, OpenCode) |
| `OPENAI_MODEL` | Chat model name |
| `OPENAI_EMBEDDING_MODEL` | Embedding model for semantic note search |
| `MONKEYAPI_URL`, `MONKEYAPI_KEY` | MoneyMonkey base URL and API key (finance) |
| `PAYPINGA_URL`, `PAYPINGA_KEY` | PayPinga base URL and API key (card tracker) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | SMTP settings for the task digest email |
| `CLIP_SCRIPT` | Clip bundle path (default `tools/clip/dist/clip.cjs`) |
| `CLIP_ALLOW_PRIVATE` | Set to `1` to allow clipping private/loopback URLs — dev and tests only |

Integration settings are seeded from these variables on first boot. After that the
database (and the Settings UI) is the source of truth, so changes apply without a
restart. The in-app **Docs → Configuration** page lists every variable.

## Authentication

The API requires a bearer token on every request (except `GET /health` and CORS preflight). Set `HUBE_API_TOKEN` on the server; requests must send `Authorization: Bearer <token>`.

- **CLI**: set `HUBE_TOKEN` to the same value — the CLI attaches it to every request automatically.
- **Frontend**: the web app asks for the token once and stores it in the browser.

## PWA and offline

hube installs as a Progressive Web App and keeps working without a connection.

**Install**

- Desktop (Chrome/Edge): open hube and click the install icon in the address bar, or use ⋮ → Install page as app.
- Android (Chrome): ⋮ → Add to Home screen → Install.
- iOS/iPadOS (Safari): Share → Add to Home Screen.

**Offline behavior**

- The service worker caches the app shell, so the UI opens even when the API is down.
- Last successful data loads are persisted in IndexedDB (up to 7 days) and restored on launch. The bearer token is not stored there.
- Writes made offline go into a persisted queue and replay, in order, when the connection returns. Automatic replays reuse the entry's idempotency key, so a dropped response cannot duplicate a write; a manual **Retry** from the drawer mints a fresh key.
- The sidebar's **Pending changes** drawer lists queued entries; retry failed ones or discard them.
- After a deploy, an update prompt reloads the app into the new build without a hard refresh.

**Conflict policy**

Queued writes send `X-Expected-Updated-At` with the version they were based on. If the entity changed on the server, the API returns `409` with the current copy and the editor shows a conflict banner: **Keep mine** retries your version against the server copy, **Use server** discards your queued write and loads the server version.

## CLI

Install once:

```bash
make install-cli
```

This runs `go install ./cmd/cli` and places the `cli` binary in your `$GOPATH/bin`. Rename it to `hube` or add an alias:

```bash
alias hube='HUBE_URL=http://your-server:8080 cli'
```

### Commands

```bash
hube tasks                   # all tasks
hube tasks --status todo     # filter by status (todo | in_progress | done)
hube notes                   # list notes with preview
hube transactions            # finance summary + recent transactions
```

`HUBE_URL` defaults to `http://localhost:8080`. Point it at your Pi or VPS:

```bash
HUBE_URL=http://tu-pi:8080 hube tasks --status todo
```

## API reference

Base path: `/api/v1`. Every request except `GET /health` needs `Authorization: Bearer <token>`.

Resource endpoints:

| Method | Path | Description |
|---|---|---|
| `GET`, `POST` | `/tasks` | List (`?status=`, `?project_id=`) or create |
| `GET`, `PUT`, `DELETE` | `/tasks/{id}` | Read, partial update, delete |
| `GET`, `POST` | `/notes` | List (`?folder_id=`) or create |
| `GET`, `PUT`, `DELETE` | `/notes/{id}` | Read, partial update, delete |
| `GET` | `/notes/search?q=` | FTS5 full-text search |
| `GET` | `/notes/graph` | Wikilink graph (nodes + edges) |
| `GET` | `/notes/{id}/backlinks` | Notes that link to this note |
| `GET` | `/notes/{id}/export` | Export one note as Markdown |
| `GET`, `PUT` | `/notes/{id}/properties` | Read or replace typed properties |
| `POST` | `/notes/semantic-search` | RAG search — body: `{ q, top_k }` |
| `POST` | `/notes/clip` | Clip a web article — body: `{ url, folder_id? }` |
| `GET`, `POST` | `/folders` | List or create folders |
| `PUT`, `DELETE` | `/folders/{id}` | Rename/reparent or delete |
| `GET`, `POST` | `/events` | List (`?from=`, `?to=`) or create |
| `GET`, `PUT`, `DELETE` | `/events/{id}` | Read, update, delete |
| `GET`, `POST` | `/apps` | List or create launcher apps |
| `GET`, `PUT`, `DELETE` | `/apps/{id}` | Read, update, delete |
| `GET`, `POST` | `/projects` | List or create projects |
| `GET`, `PUT`, `DELETE` | `/projects/{id}` | Read, update, delete |
| `GET`, `POST` | `/wishlist` | List or create wishlist items |
| `GET`, `PUT`, `DELETE` | `/wishlist/{id}` | Read, update, delete |
| `GET`, `POST` | `/diagrams` | List or create diagrams |
| `GET`, `PUT`, `DELETE` | `/diagrams/{id}` | Read, update, delete |
| `GET`, `PUT` | `/settings` | Read (keys masked) or update settings |
| `POST` | `/email/digest` | Send the task digest email via SMTP |
| `GET` | `/finance/summary` | MoneyMonkey balance + transactions |
| `GET` | `/cards/summary` | PayPinga card tracker summary |
| `POST` | `/ai/chat` | AI Playground — body: `{ messages[] }` |
| `POST` | `/backup` | Trigger an immediate database backup |
| `GET` | `/export` | Download a ZIP export of all data |
| `GET` | `/health` | Health check — no auth |

## Roadmap

Pending work, context, and acceptance criteria live in
[`docs/roadmap.md`](docs/roadmap.md).

## CI/CD

- `.github/workflows/ci.yml` runs on every push and pull request: backend
  (`go build`, `go vet`, `go test -race`, plus the clip extractor tests),
  frontend (type check, build, tests), and the Tauri desktop build. On `main`
  it also publishes the API and web images to GHCR.
- `.github/workflows/deploy.yml` builds the same images on every push to
  `main` and deploys them to the VPS over SSH.

Required secrets: `GITHUB_TOKEN` (automatic), plus `VPS_HOST`, `VPS_USER`, and
`VPS_SSH_KEY` for deploys.

## Deploy

Pull and run the published images on any server:

```bash
docker pull ghcr.io/011010/hube-api:latest
docker pull ghcr.io/011010/hube-web:latest
```

Every push to `main` deploys automatically to `/opt/husari/apps/hube` using
`docker-compose.deploy.yml`. To deploy manually, copy that compose file to the
server and run:

```bash
docker compose -f docker-compose.deploy.yml pull
docker compose -f docker-compose.deploy.yml up -d
```

## Self-hosted via Tailscale

Run `hube` privately on your own machine and access it only from devices joined to your Tailnet.

### 1. Install Tailscale on the server

```bash
brew install --cask tailscale
sudo tailscale up
```

Get the Tailscale IP and DNS name:

```bash
tailscale ip -4
tailscale status
```

Example DNS name: `mac-mini-de-ios-ho.tailed673f.ts.net`.

### 2. Configure the environment

```bash
cp .env.example .env.tailscale
```

Edit `.env.tailscale` and set `HUBE_DOMAIN` to your Tailscale DNS name. Leave external API keys empty if you don't use them.

### 3. Build and run locally

```bash
docker compose -f docker-compose.tailscale.yml --env-file .env.tailscale up -d
```

This builds the backend and frontend images locally, then starts the stack on port `80`.

The database lives in `./data/hube.db`. To reuse an existing database, copy it (along with any `hube.db-wal` and `hube.db-shm` files) into `./data/` before starting the containers.

### 4. Access from any device in the Tailnet

Open the browser on a phone, tablet, or laptop that is also logged into the same Tailscale account:

```text
http://mac-mini-de-ios-ho.tailed673f.ts.net
```

Or use the Tailscale IP directly:

```text
http://100.73.49.95
```

### 5. Point the CLI at the remote server

Install the CLI locally:

```bash
make install-cli
```

Add to your shell profile (e.g. `~/.zshrc`):

```bash
export PATH="$HOME/go/bin:$PATH"
alias hube='HUBE_URL=http://mac-mini-de-ios-ho.tailed673f.ts.net cli'
```

Then reload your shell and use:

```bash
hube tasks
hube notes
hube transactions
```

### Keeping the server available

- Disable automatic sleep when connected to power: `System Settings > Battery > Options`.
- Enable Tailscale to start on login: `System Settings > General > Login Items`.
- Enable Docker Desktop to start on login: `Docker Desktop > Settings > General`.

### Optional: internal HTTPS

Tailscale provides HTTPS certificates for `.ts.net` names. To enable it, turn on **Tailscale HTTPS** in the admin DNS panel, update `HUBE_DOMAIN` in `.env.tailscale`, and change the Caddyfile to use that domain.
