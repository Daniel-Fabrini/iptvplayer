# "Configurar através do telemóvel" — QR onboarding over the LAN

Status: implemented (Android TV shell + web app). **Not tested on real devices** (no TV/phone pair was
available while building it): everything below is covered by unit/integration tests on the JVM and in
jsdom, not by a real two-device run.

## What the user does

1. On the TV: *Fontes → Adicionar fonte → Configurar através do telemóvel* (also on the Sources screen).
   The TV shows a large QR code, "Lê este código com a câmara do teu telemóvel para configurar o NEXUS",
   a 5-minute countdown, the address `IP:porta` and a note about Wi‑Fi client isolation.
2. The phone (no app; any modern Android/iOS browser) scans the code and opens a page **served by the
   TV itself** on the local network: "NEXUS — Ligar a tua televisão".
3. Both screens show the same 4-digit confirmation code. The user fills *Nome da lista*, *Tipo*
   (Xtream Codes: servidor, utilizador, palavra-passe · M3U URL), checks the code in a confirmation
   dialog and taps **ENVIAR PARA A TELEVISÃO**.
4. The TV shows a summary (type, name, server host — never the username or password) and asks for
   confirmation plus the usual authorisation declaration. Then it validates (sync) and imports the
   list as a **new** source via `SourceManager.add` + `sync`. Existing sources are never touched; a source
   that fails validation is removed again.
5. The phone shows "Configuração enviada. Podes regressar à televisão." **only after** the TV reports a
   successful import. On failure (wrong password, unreachable server, empty/invalid list) the phone shows
   the specific reason and can correct and resend within the same session.

No cloud, no account, no Internet needed: phone and TV only need to be on the same LAN.

## Architecture

| Piece | Where |
|---|---|
| LAN HTTP server (plain `java.net.ServerSocket`, worker pool of 4) | `apps/android/.../PairingServer.kt` |
| HTTP parsing / routing / limits | `PairingHttp.kt` |
| Session state machine (expiry, single use, 5-failure burn, replay) | `PairingSession.kt` (+ `PairingPayload`) |
| Crypto (HKDF-SHA256 RFC 5869 via `HmacSHA256`, AES-256-GCM via `javax.crypto`) | `PairingCrypto.kt` |
| LAN IPv4 selection | `PairingNetwork.kt` |
| Android glue, bridge, lifecycle | `PairingHost.kt`, `NexusBridge.pairingStart/Stop/Result`, `MainActivity.onStop/onDestroy` |
| Phone page (separate Vite entry, no React, no CDN, no fonts) | `apps/mobile/pair.html`, `src/pairing/phone/*` |
| Shared crypto/protocol (TS) | `src/pairing/crypto.ts` (@noble/ciphers + @noble/hashes), `src/pairing/protocol.ts` |
| TV controller + screen | `src/pairing/tvPairing.ts`, `src/screens/PairPhone.tsx` (`/sources/pair`), QR via `uqr` (SVG) |

The phone page is built into `dist/pair.html` + `dist/assets/pair-*.js|css` and therefore bundled in the
APK under `assets/www/` with the rest of the UI. The server serves only `pair.html` and files under
`www/assets/` matching `^[A-Za-z0-9][A-Za-z0-9._-]*\.(js|css|woff2|svg|png)$` (no source maps, no
traversal).

### Routes

| Request | Answer |
|---|---|
| `GET /p/<id>` | 301 → `/p/<id>/` (browsers keep the `#k=` fragment) |
| `GET /p/<id>/` | phone page; `Content-Security-Policy: default-src 'self'; connect-src 'self'; frame-ancestors 'none'…` |
| `GET /p/<id>/assets/<file>` | the page's script/style |
| `POST /p/<id>/hello` | sealed `{t:"hello"}` → TV shows "Telemóvel ligado" + code |
| `POST /p/<id>/submit` | sealed `{t:"config", p:{…}}` → TV gets the configuration |
| `GET /p/<id>/status` | `{"state":"waiting|connected|received|done|failed|expired|closed","result":…}` (no secrets); phone polls every 1.5 s |
| other session id | 404 · expired/burned/closed session: 410 · bad body/tag/replay: 403 · import in progress: 409 |

Limits: request head ≤ 8 KB (431), body ≤ 64 KB (413), `Content-Length` required, no chunked bodies,
5 s read timeout, 40 requests / 10 s per client IP (429), `Connection: close`, `Cache-Control: no-store`.
Nothing about requests (paths, bodies, addresses) is logged.

### Lifecycle

- Starts only when the pairing screen opens (`pairingStart`); binds to the TV's private Wi‑Fi/Ethernet
  IPv4 (never `0.0.0.0`), random port 49152–65535 (10 attempts).
- Stops on: expiry (5 min), 5 rejected bodies (burned), successful import (+20 s so the phone can read
  the result), Cancel / leaving the screen (`pairingStop`), **the Activity going to the background**
  (`onStop`; the page receives `{type:"error",code:"stopped"}` and offers a new code), `onDestroy`.
- Events reach the page as `window.__nexusPairing({type:'connected'|'payload'|'expired'|'error', sessionId, …})`.
- `pairingResult(sessionId, ok, key)` gives the phone the TV verdict (`ok`, `rejected`, `auth`,
  `network`, `empty`, `invalid`, `other`). A failed import puts the session back to accepting a corrected
  submission (counter must still increase); success closes it for good.

Background limitation: Android may stop a backgrounded app's sockets at any time, and the page cannot
run anyway, so the server deliberately runs only while the pairing screen is in the foreground. No
foreground service is used.

## Cryptography

Plain `http://` is unavoidable: no publicly trusted certificate can be issued for a LAN IP, and a
self-signed one shows a full-page browser warning. On a non-secure page `crypto.subtle` does not exist
(only `crypto.getRandomValues`). Therefore the payload is protected at the application layer with the
audited, dependency-free **@noble/ciphers** (AES-GCM) and **@noble/hashes** (HKDF-SHA256), bundled into
the phone page; the TV uses `javax.crypto` (no custom primitives).

- The TV creates a 128-bit session id and a **256-bit secret** (`SecureRandom`).
- QR URL: `http://<ip>:<port>/p/<sessionId>/#k=<base64url(secret)>`. The secret is **only in the fragment**,
  which browsers never send in requests or `Referer` (the page also sets `no-referrer`).
- `key = HKDF-SHA256(ikm=secret, salt=sessionId, info="nexus-pair-v1", 32)`
- `code = HKDF-SHA256(secret, salt=sessionId, info="nexus-pair-confirm", 4)` → uint32 mod 10000, 4 digits.
- Body = `{v:1, c:<counter>, n:<12-byte nonce>, ct:<AES-256-GCM(ciphertext‖tag)>}`, associated data
  `"<sessionId>|<counter>"`. The counter is `max(last+1, Date.now())` so a reopened page never goes back.
- The TV rejects: bad tag, counter ≤ last accepted, nonce seen before, wrong message type (`hello` vs
  `config`), invalid payload. 5 rejections burn the session.
- Interoperability is pinned by a vector produced by `crypto.ts` and asserted in both
  `pairing.test.ts` and `PairingCryptoTest.kt`; HKDF is checked against RFC 5869 A.1–A.3.
- Credentials exist on the TV only in memory until `SourceManager.add` seals them in the existing
  encrypted storage (Keystore / non-extractable WebCrypto key). They are never put in the QR code, the
  URL, the status endpoint, the TV screen or any log (Kotlin or JS).

## Threat model

| Attacker | Outcome |
|---|---|
| Passive eavesdropper on the Wi‑Fi | Sees the session id, the page and ciphertext; **cannot** read or forge the configuration (secret never on the wire). |
| Another LAN device guessing/scanning | Needs the random port and 128-bit id (404 otherwise); without the secret every body is rejected; 5 failures burn the session. Cannot trigger "Telemóvel ligado" (hello is authenticated). |
| Replay of a captured body | Rejected (counter + nonce); after success the session is closed (410). |
| Someone who photographs the QR | Gets the secret, but must be on the same LAN within 5 minutes; the TV owner sees the summary and must confirm on the TV; the code check exposes a second phone. |
| **Active MITM on the LAN** (ARP spoofing, rogue AP) able to rewrite HTTP | **Residual risk.** It can serve a modified phone page that reads the fragment secret and the typed credentials. Mitigations: fragment-only secret, confirmation code on both screens, explicit TV confirmation with the server host visible, 5-minute single-use sessions, CSP. This cannot be closed without HTTPS with a trusted certificate (impossible for a LAN IP) or a native phone app; it is the accepted trade-off of the no-cloud, no-app requirement. |
| Malicious page content injected via the payload | Payload is re-validated on both sides (types, lengths, http/https only), rendered as text, and goes through the normal `SourceManager` validation. |

## Network issues and limitations

- **No Wi‑Fi/Ethernet** → "A televisão não está ligada a uma rede Wi‑Fi ou por cabo." **No private IPv4**
  (IPv6-only, cellular, VPN-only) → specific message. Cellular (`rmnet`, `ccmni`…) and VPN (`tun`,
  `ppp`, `ipsec`) interfaces are never used.
- **Client isolation / guest networks** block phone→TV traffic; the TV explains it ("Se o telemóvel não
  abrir a página, a tua rede pode bloquear comunicação entre dispositivos…") and shows `IP:porta` as a
  fallback. The phone page retries hello/status with back-off and explains the same after 3 failures.
- The SSID is not shown (`ssidAvailable:false`): reading it needs location permission on Android 8.1+.
- Some browsers' "HTTPS-only" modes warn before opening `http://` LAN pages; the user can continue.
- **App Links / Universal Links do not apply**: they need an `https` verified domain, not an http LAN IP.
  The web page is the universal path; a future native phone app could use them with a cloud relay.
- Cleartext: the server is inbound, so `network_security_config` (outbound) does not apply; `INTERNET`
  and `ACCESS_NETWORK_STATE` are already declared; no new permission is needed.

## Future remote (prepared, not implemented)

- Model: `PairedDevice { deviceId, name, pairedAt, revoked }` (`src/pairing/remote.ts`). Pairing would
  reuse this onboarding flow but persist a per-device key (sealed in `SecureStore`) instead of closing.
- Route: `POST /r/<deviceId>` with the same AEAD envelope (`{v,c,n,ct}`, AD = `deviceId|counter`, strictly
  increasing counter per device), messages `dpad{dir}`, `ok`, `back`, `home`, `playpause`,
  `channel{delta}`, `search{text}`, `text{text}` (validator `parseRemoteMessage`, tested). Revoking
  deletes the key; a revoked device gets 410.
- `PairingCrypto` / `crypto.ts` (key derivation, seal/open, replay window) and `PairingHttp` are reusable
  as is. No "paired devices" UI exists yet because nothing pairs devices persistently — it would be dead UI.

## Tests

- TS: `src/pairing/pairing.test.ts` (crypto vector, tamper/replay/nonce reuse, URL fragment-only secret,
  form validation, client against a fake TV, controller: states, expiry, burn, cancel, invalid
  credentials path, import keeps existing sources, remote envelope), `src/pairing/phone/page.test.ts`
  (real phone page in jsdom), `src/test/pair-phone.test.tsx` (TV screen states, no password on screen).
- Kotlin (JVM): `PairingCryptoTest` (RFC 5869 A.1–A.3, JS vector, base64url), `PairingSessionTest`
  (state machine, expiry, single use, burn, replay, payload validation, LAN address choice),
  `PairingHttpTest` (parsing limits, routes), `PairingServerTest` (real HTTP on localhost: page, assets,
  hello, submit, status, 301/403/404/405/409/410/413, linger stop, expiry stop).
- Not tested: real phones/TVs, real Wi‑Fi isolation, camera QR readability at distance, Android lint on
  this code (no Android SDK 35 platform available locally; CI runs `lintDebug`).
