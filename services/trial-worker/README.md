# nexus-trial (Cloudflare Worker)

Remembers when each device was first seen, so uninstalling/reinstalling NEXUS does not restart the
free trial (production, 3 days) or the closed-test period (16 days).

- `POST /v1/first-seen` with `{"device":"<64 lowercase hex>","app":"app.nexus.player","channel":"closed"|"production"}`
  (`content-type: application/json`, body <= 512 bytes, no other fields).
  Returns `{"firstSeen":<ms>,"created":true|false,"now":<server ms>}`. The time is always the server's.
- `GET /v1/health` -> `{"ok":true}`.

Storage: one KV namespace bound as `TRIAL`; key `<channel>:<device>`, value = first-seen ms. `device` is
SHA-256(ANDROID_ID + ":" + package + ":nexus-trial-v1"), computed on the phone, so no identifier, IP or
other personal data reaches or is stored by the worker. Tests: `npx vitest run --project trial-worker` (root).

## Deploy with the Cloudflare REST API

Token needs: Workers Scripts:Edit, Workers KV Storage:Edit. Set `ACCOUNT` and `TOKEN`.

```sh
API=https://api.cloudflare.com/client/v4/accounts/$ACCOUNT
# 1. KV namespace (once) -> note result.id
curl -sX POST "$API/storage/kv/namespaces" -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"title":"nexus-trial"}'
KV_ID=...
# 2. Upload the module script with its KV binding
cat > metadata.json <<JSON
{"main_module":"worker.js","compatibility_date":"2026-11-01",
 "bindings":[{"type":"kv_namespace","name":"TRIAL","namespace_id":"$KV_ID"}]}
JSON
curl -sX PUT "$API/workers/scripts/nexus-trial" -H "Authorization: Bearer $TOKEN" \
  -F "metadata=@metadata.json;type=application/json" \
  -F "worker.js=@worker.js;type=application/javascript+module"
# 3. Enable the workers.dev route
curl -sX POST "$API/workers/scripts/nexus-trial/subdomain" -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"enabled":true}'
# 4. Check (subdomain: GET $API/workers/subdomain)
curl https://nexus-trial.<subdomain>.workers.dev/v1/health
```

Then build the app with `-PnexusTrialUrl=https://nexus-trial.<subdomain>.workers.dev` (or put
`nexusTrialUrl=...` in `~/.gradle/gradle.properties` / CI). Empty (default) disables the check.
