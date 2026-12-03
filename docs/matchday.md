# NEXUS Matchday

Football fixtures, live scores, results, followed matches and reminders, linked to channels in the
viewer's own playlists. This document is the contract between the web app (`apps/mobile`), the core
library (`packages/core`), the Android shell (`apps/android`) and the optional relay
(`services/matchday-relay`).

## Principles

- **Real data only.** Matches come from a licensed data API (football-data.org v4). With no data
  source configured the app says so; it never shows invented fixtures. (`DemoSportsProvider` in
  core is for tests only and is never shown in the UI.)
- **No new architecture.** NEXUS has no backend and no user accounts: Matchday data lives on the
  device (localStorage / IndexedDB) and is included in backups, like favourites and sources.
- **Keys stay confidential.** Two ways to reach the provider:
  1. **Own key on the device** (personal use): the viewer's football-data.org token is stored in the
     Android Keystore (`SecureStore`, under a key the WebView cannot read back). The native proxy
     adds the header for `api.football-data.org` only. The key never reaches JavaScript after it is
     saved, never appears in a URL and is never part of a backup.
  2. **Relay** (distribution): `services/matchday-relay` holds one key in an environment variable,
     caches responses for every viewer and exposes the same `/v4/...` paths. The app only knows the
     relay's URL.
- **Times.** Stored and transported as UTC epoch milliseconds. Shown with `Intl.DateTimeFormat`
  in an IANA time zone: the device's (default) or one chosen in Settings. Never a fixed offset.
- **Broadcast links are never guessed.** A match is linked to a channel only when that channel's
  programme guide has a programme around kick-off naming both teams, or when the viewer linked it
  by hand. A channel's name alone (e.g. "Sport TV 1") is never evidence.
- **Free plan.** football-data.org's free tier has delayed scores (delay not stated by the provider).
  The app labels scores as delayed unless the viewer says their plan includes live scores.

## Provider: football-data.org v4

Sources: https://docs.football-data.org/general/v4/match.html,
https://docs.football-data.org/general/v4/lookup_tables.html,
https://docs.football-data.org/general/v4/policies.html, https://www.football-data.org/pricing.

- Base `https://api.football-data.org/v4`, header `X-Auth-Token: <token>`.
- `GET /v4/matches?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD` (UTC dates), `GET /v4/matches/{id}`.
- Status → NEXUS: `SCHEDULED`/`TIMED` → `scheduled`, `IN_PLAY` → `live`, `PAUSED` → `halftime`,
  `EXTRA_TIME` → `extra_time`, `PENALTY_SHOOTOUT` → `penalties`, `FINISHED` → `finished`,
  `SUSPENDED` → `suspended`, `POSTPONED` → `postponed`, `CANCELLED` → `cancelled`, `AWARDED` → `awarded`.
- Free tier: 12 competitions, 10 calls/min. Attribution required ("Football data provided by the
  Football-Data.org API"). Crests are copyrighted: NEXUS shows team monograms unless the viewer
  turns crests on in Settings.

## Android contract (`window.NexusAndroid`)

All methods are optional on the JS side (older shells lack them).

| Method | Returns | Meaning |
|---|---|---|
| `sportsKeySet(key)` | boolean | Stores the football-data.org token in SecureStore (not readable through `secureGet`). Max 128 chars, `[A-Za-z0-9]`. |
| `sportsKeyPresent()` | boolean | A token is stored. |
| `sportsKeyClear()` | boolean | Removes it. |
| `matchdaySchedule(json)` | boolean | Replaces every scheduled reminder (format below). |
| `notificationStatus()` | `"granted" \| "denied" \| "default"` | System notification permission for the app ("default" = not asked yet on Android 13+). |
| `requestNotifications()` | boolean | Shows the system prompt (Android 13+) or the app's notification settings. The result arrives as `window.__nexusNotifications(status)`. |
| `exactAlarms()` | boolean | Exact alarms are allowed (Android 12+: user setting; earlier: always true). |
| `openExactAlarmSettings()` | boolean | Opens the system page to allow exact alarms. |

Native fetch with the stored token: `GET /__nexus/sports?url=<encoded https://api.football-data.org/v4/...>`
(same rules as `/__nexus/fetch`; any other host → 502 with `X-Nexus-Error: UnsupportedUrl`;
no token → 401 with `X-Nexus-Error: NoSportsKey`).

### Schedule JSON (`matchdaySchedule`)

```json
{
  "timeZone": "Europe/Lisbon",
  "relay": "https://relay.example/v4",
  "items": [
    { "id": "fd:123", "providerId": "123", "home": "Sporting CP", "away": "SL Benfica",
      "competition": "Primeira Liga", "start": 1764793800000, "reminders": [30, 15, 5, 0] }
  ]
}
```

- `relay` is null when the device token is used. `reminders` ⊆ {30, 15, 5, 0} (0 = kick-off); an
  empty list means followed without notifications (no alarms).
- The shell schedules one alarm per future reminder (exact when allowed, otherwise inexact and
  possibly a few minutes late), keeps the schedule across reboots and replaces it on every call.
- When an alarm fires the shell re-reads the match (`/v4/matches/{providerId}`, via the token or
  the relay, 10 s budget). Cancelled → "cancelled" notice; postponed → "postponed"; start moved by
  more than a minute → "time changed" notice and the match's alarms are rescheduled; otherwise the
  reminder. If the check fails the reminder is posted from the known schedule.
- Every posted notification is also queued for the page: `window.__nexusMatchday(json)` with
  `{ "key": "fd:123:reminder15:1764793800000", "type": "reminder15", "matchId": "fd:123", "at": <ms>, "start": <ms> }`.
  Types: `reminder30`, `reminder15`, `reminder5`, `started`, `postponed`, `cancelled`, `time_changed`.
  The key is the de-duplication key used by the in-app inbox (same format as `matchNoticeKey` in core).
- Tapping a notification opens the app at `#/matchday/<id>`.

## Relay contract (`services/matchday-relay`)

- Node 20, no dependencies. `FOOTBALL_DATA_TOKEN` (required), `PORT` (default 8787),
  `ALLOWED_ORIGINS` (comma-separated, for browsers; the Android shell needs none).
- `GET /v4/matches` (only `date`, `dateFrom`, `dateTo`, `status`, `competitions`, `ids`), `GET /v4/matches/{id}`,
  `GET /healthz`. Anything else → 404. Responses are football-data.org's JSON unchanged.
- In-memory cache: responses containing live matches 20 s, otherwise 5 min, only finished 1 h.
  Upstream budget: at most 9 calls per minute (free tier 10); over budget → stale cache or 503.
- The token is never logged or returned.

## Storage on the device

| Key / store | Content |
|---|---|
| `nexus.matchday.settings.v1` (localStorage) | data source (`device` / `relay` / none), relay URL, crests on/off, live-score plan flag |
| `nexus.timezone.v1` (localStorage) | chosen IANA zone; absent = device zone (whole app) |
| `nexus.matchday.v1` (localStorage) | followed matches (one per match id: reminders, last known start/status, teams), favourite teams and competitions, manual channel links |
| `nexus.matchday.inbox.v1` (localStorage) | notifications (key-unique, newest 100) |
| IndexedDB `sports` | cached days (`day:<zone>:<yyyy-mm-dd>`) and matches, with fetch time |

Backups include settings (not the token), followed matches, favourites and manual links.
