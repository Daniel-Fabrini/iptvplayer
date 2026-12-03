# Matchday relay

Optional, dependency-free Node service for the NEXUS Matchday feature. It sits between the app and
[football-data.org](https://www.football-data.org/) v4 so the API token stays on a server instead of
on every device, and so many devices share one small, cached upstream budget.
Contract: `docs/matchday.md`, section "Relay contract".

## Routes

| Route | Notes |
|---|---|
| `GET /v4/matches` | Only `date`, `dateFrom`, `dateTo` (`YYYY-MM-DD`), `status` (football-data statuses, comma-separated), `competitions` (codes/ids, comma-separated), `ids` (numbers, comma-separated) are forwarded. Invalid values → 400. Other params are dropped. |
| `GET /v4/matches/{id}` | Digits only. |
| `GET /healthz` | `{"ok":true}`, never calls upstream. |
| `OPTIONS` | CORS preflight, only for origins in `ALLOWED_ORIGINS`. |

Anything else → 404 (unknown path) or 405 (wrong method). Bodies are football-data.org's JSON unchanged.
Upstream 4xx pass through, except 401/403 which become a generic 502.

Caching (in memory, max 500 entries): 20 s if any match is live (`IN_PLAY`, `PAUSED`, `EXTRA_TIME`,
`PENALTY_SHOOTOUT`), 1 h if all are `FINISHED`/`AWARDED`/`CANCELLED`, otherwise 5 min. Concurrent
identical requests share one upstream call. At most `BUDGET_PER_MINUTE` upstream calls per rolling
minute; when over budget, rate-limited (429), failing or timing out (10 s), the relay serves the stale
cached copy (`X-Relay-Cache: stale`) or answers 503 with `Retry-After` (504 on timeout, 502 on errors).
Response headers: `X-Relay-Cache: hit|miss|stale`, `Cache-Control: public, max-age=<remaining ttl>`, `Vary: Origin`.

## Environment

| Variable | Default | |
|---|---|---|
| `FOOTBALL_DATA_TOKEN` | — | Required; the process exits at start-up without it. |
| `PORT` | `8787` | |
| `ALLOWED_ORIGINS` | empty | Comma-separated exact origins allowed for browsers. The Android shell needs none. |
| `BUDGET_PER_MINUTE` | `9` | Free tier allows 10/min. |

## Run locally

```sh
FOOTBALL_DATA_TOKEN=... ALLOWED_ORIGINS=http://localhost:5173 node services/matchday-relay/server.mjs
curl localhost:8787/healthz
curl 'localhost:8787/v4/matches?date=2026-12-03'
```

Tests (no network, fake fetch and clock):

```sh
npx vitest run --root services/matchday-relay --config vitest.config.mjs
```

## Deploy

Runs on any host that runs Node 20+ (a VM, a PaaS, or a container such as `node:20-alpine` with
`CMD ["node", "server.mjs"]`). Set the token as a secret in the host's configuration, put the relay
behind HTTPS, and run a single instance (the cache and budget are per process). The relay never logs
the token or request headers.

## football-data.org terms

Per football-data.org's terms: keep the API token confidential (never ship it in a client or
repository), use one key per application, and attribute the data to football-data.org in the app.
