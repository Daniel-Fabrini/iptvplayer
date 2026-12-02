# NEXUS Cloud API

**Status: Draft, not implemented.** `openapi.yaml` is the contract proposal for the NestJS backend (see `../architecture.md` §7). Review it before Phase 1 implementation.

## View and lint

```sh
npx @redocly/cli preview-docs docs/api/openapi.yaml   # local docs preview
npx @redocly/cli lint docs/api/openapi.yaml           # lint against OpenAPI 3.1 rules
```

## Conventions

- **Versioning:** the URL prefix is `/v1`. Additive changes don't change the version. Breaking changes create `/v2`, and the old version stays available for at least 2 app release cycles.
- **Auth:**
  - Every endpoint except register, login, refresh and webhooks takes `Authorization: Bearer <access JWT>`.
  - Access tokens last 15 minutes.
  - Refresh tokens are device-bound and rotate on every use.
- **Errors:** RFC 9457 `application/problem+json` with a stable machine `code` (for example `device_limit_reached`, `trial_already_used`, `purchase_linked_elsewhere`).
- **Rate limits:** every response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`. A `429` also includes `Retry-After`.
- **Idempotency:** purchase and checkout endpoints require an `Idempotency-Key` header (UUID). The server stores keys for 24 h in Redis. Webhooks are de-duplicated by the provider's event ID.
- **Pagination / sync:**
  - Pull requests use an opaque `since` cursor plus `limit`. Responses return `next_cursor` and `has_more`.
  - Push requests send `If-Match` with the collection ETag; the server answers `412` when the ETag is stale.
  - Server timestamps are authoritative (last-writer-wins per field).
- **Privacy:** the API never accepts or returns stream URLs or source credentials. Sync uses hashed `item_key`s. AI endpoints accept only a user-consented metadata digest.
- **Time:** all timestamps are RFC 3339 UTC. Trial expiry is computed from server time only.
