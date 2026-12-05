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
├── desktop/            # Tauri 2.0 desktop app (WIP)
├── docker-compose.yml
└── Makefile
```

## Running locally

### Prerequisites

- Go 1.22+
- Node.js 22 + pnpm
- (Optional) Docker

### Dev mode

```bash
make dev          # starts API on :8090 + frontend on :5173 in parallel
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
| `HUBE_API_TOKEN` | — | **Required.** Bearer token the API requires on every request. Generate with `openssl rand -hex 32` |
| `PORT` | `8090` | API listen port |
| `DB_PATH` | `./hube.db` | SQLite database path |
| `MONKEYAPI_URL` | — | MoneyMonkey base URL (finance) |
| `MONKEYAPI_KEY` | — | MoneyMonkey API key |
| `PAYPINGA_URL` | — | PayPinga base URL (card tracker) |
| `PAYPINGA_KEY` | — | PayPinga API key |
| `CLAUDE_API_KEY` | — | Anthropic API key (AI Playground) |
| `OPENAI_BASE_URL` | — | OpenAI-compatible base URL (Ollama, OpenRouter, OpenCode) |
| `OPENAI_API_KEY` | — | API key for the OpenAI-compatible provider |

## Authentication

The API requires a bearer token on every request (except `GET /health` and CORS preflight). Set `HUBE_API_TOKEN` on the server; requests must send `Authorization: Bearer <token>`.

- **CLI**: set `HUBE_TOKEN` to the same value — the CLI attaches it to every request automatically.
- **Frontend**: the web app asks for the token once and stores it in the browser.

## CLI

Install once:

```bash
make install-cli
```

This runs `go install ./cmd/cli` and places the `cli` binary in your `$GOPATH/bin`. Rename it to `hube` or add an alias:

```bash
alias hube='HUBE_URL=http://your-server:8090 cli'
```

### Commands

```bash
hube tasks                   # all tasks
hube tasks --status todo     # filter by status (todo | in_progress | done)
hube notes                   # list notes with preview
hube transactions            # finance summary + recent transactions
```

`HUBE_URL` defaults to `http://localhost:8090`. Point it at your Pi or VPS:

```bash
HUBE_URL=http://tu-pi:8090 hube tasks --status todo
```

## API reference

Base path: `/api/v1`

| Method | Path | Description |
|---|---|---|
| `GET` | `/tasks` | List tasks (optional `?status=`) |
| `POST` | `/tasks` | Create task |
| `PUT` | `/tasks/{id}` | Update task |
| `DELETE` | `/tasks/{id}` | Delete task |
| `GET` | `/notes` | List notes |
| `POST` | `/notes` | Create note |
| `PUT` | `/notes/{id}` | Update note |
| `DELETE` | `/notes/{id}` | Delete note |
| `GET` | `/folders` | List folders |
| `GET` | `/events` | List calendar events |
| `GET` | `/projects` | List projects |
| `GET` | `/apps` | List launcher apps |
| `GET` | `/settings` | Get all settings |
| `PUT` | `/settings` | Update settings |
| `GET` | `/finance/summary` | Balance + recent transactions |
| `GET` | `/cards/summary` | Card tracker summary |
| `POST` | `/ai/chat` | AI Playground — send message to agent |
| `GET` | `/health` | Health check |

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
