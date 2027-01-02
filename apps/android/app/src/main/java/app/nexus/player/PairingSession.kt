package app.nexus.player

import org.json.JSONObject

/**
 * One pairing session (pure logic, unit-tested on the JVM): the state machine behind the phone's
 * /hello, /submit and /status requests. Security properties (docs/qr-onboarding.md):
 * - every hello/submit body is AES-GCM sealed with the key derived from the QR secret;
 * - the counter must strictly increase and a nonce is never accepted twice (replay);
 * - [MAX_FAILURES] rejected bodies burn the session;
 * - it expires at [expiresAt]; once the TV reports a successful import it accepts nothing more.
 * The decrypted configuration is handed to the page once and never logged or kept here.
 */
class PairingSession(
    val id: String,
    secret: ByteArray,
    val expiresAt: Long,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    enum class State { WAITING, CONNECTED, RECEIVED, DONE, FAILED, EXPIRED, BURNED, CLOSED }

    sealed class Outcome {
        /** Accepted. [payload] is the decrypted configuration (submit only). */
        data class Accepted(val payload: JSONObject? = null) : Outcome()
        /** Bad body, bad tag, replay, wrong message type (counts as a failure). */
        data object Rejected : Outcome()
        /** A configuration is being imported on the TV; try again later. */
        data object Busy : Outcome()
        /** Expired, burned, closed or done: HTTP 410. */
        data object Gone : Outcome()
        /** This rejection burned the session (5th failure). */
        data object Burned : Outcome()
    }

    private val key = PairingCrypto.deriveKey(secret, id)
    val code: String = PairingCrypto.confirmCode(secret, id)

    @Volatile var state: State = State.WAITING
        private set
    var failures = 0
        private set
    /** Result key reported by the TV after an import attempt (see protocol.ts RESULT_KEYS). */
    var result: String? = null
        private set
    private var lastCounter = -1L
    private val nonces = HashSet<String>()

    val isOpen: Boolean get() = state in OPEN

    /** Marks the session expired when its time is up. True when this call expired it. */
    @Synchronized fun checkExpiry(): Boolean {
        if (isOpen && state != State.RECEIVED && clock() >= expiresAt) { state = State.EXPIRED; return true }
        return false
    }

    @Synchronized fun hello(body: String): Outcome {
        checkExpiry()
        if (!isOpen) return Outcome.Gone
        val msg = open(body) ?: return fail()
        if (msg.optString("t") != "hello") return fail()
        if (state == State.WAITING) state = State.CONNECTED
        return Outcome.Accepted()
    }

    @Synchronized fun submit(body: String): Outcome {
        checkExpiry()
        if (!isOpen) return Outcome.Gone
        if (state == State.RECEIVED) return Outcome.Busy
        if (state == State.WAITING) return fail() // hello first: the TV shows the code before anything is sent
        val msg = open(body) ?: return fail()
        if (msg.optString("t") != "config") return fail()
        val payload = PairingPayload.validate(msg.optJSONObject("p")) ?: return fail()
        state = State.RECEIVED
        result = null
        return Outcome.Accepted(payload)
    }

    /** The TV's verdict. ok closes the session for good; otherwise the phone may correct and send again. */
    @Synchronized fun report(ok: Boolean, resultKey: String): Boolean {
        if (state != State.RECEIVED && state != State.CONNECTED && state != State.FAILED) return false
        result = resultKey.takeIf { RESULT.matches(it) } ?: "other"
        state = if (ok) State.DONE else State.FAILED
        return true
    }

    @Synchronized fun close() { if (state != State.DONE) state = State.CLOSED }

    /** GET /status: no secrets, only the state and the TV's result key. */
    @Synchronized fun statusJson(): String {
        checkExpiry()
        val s = when (state) {
            State.WAITING -> "waiting"
            State.CONNECTED -> "connected"
            State.RECEIVED -> "received"
            State.DONE -> "done"
            State.FAILED -> "failed"
            State.EXPIRED -> "expired"
            State.BURNED, State.CLOSED -> "closed"
        }
        return JSONObject().put("state", s).apply { result?.let { put("result", it) } }.toString()
    }

    private fun fail(): Outcome {
        failures++
        if (failures >= MAX_FAILURES) { state = State.BURNED; return Outcome.Burned }
        return Outcome.Rejected
    }

    /** Parses and decrypts a sealed body {v, c, n, ct}; null when anything is wrong (tamper, replay, malformed). */
    private fun open(body: String): JSONObject? = runCatching {
        val o = JSONObject(body)
        if (o.optInt("v") != 1) return null
        val c = o.get("c")
        if (c !is Number) return null
        val counter = c.toLong()
        if (counter.toDouble() != c.toDouble() || counter < 0 || counter <= lastCounter) return null
        val n = o.getString("n")
        if (n in nonces) return null
        val nonce = PairingCrypto.b64urlDecode(n)
        val plain = PairingCrypto.open(key, id, counter, nonce, PairingCrypto.b64urlDecode(o.getString("ct")))
        lastCounter = counter
        nonces.add(n)
        JSONObject(String(plain, Charsets.UTF_8))
    }.getOrNull()

    companion object {
        const val MAX_FAILURES = 5
        const val TTL_MS = 5 * 60_000L
        private val OPEN = setOf(State.WAITING, State.CONNECTED, State.RECEIVED, State.FAILED)
        private val RESULT = Regex("^(ok|rejected|auth|network|empty|invalid|other)$")
        val SESSION_ID = Regex("^[A-Za-z0-9_-]{22}$")

        fun create(now: Long, clock: () -> Long = System::currentTimeMillis): Pair<PairingSession, ByteArray> {
            val secret = PairingCrypto.randomBytes(PairingCrypto.SECRET_BYTES)
            val id = PairingCrypto.b64url(PairingCrypto.randomBytes(16))
            return PairingSession(id, secret, now + TTL_MS, clock) to secret
        }

        /** The QR URL: the secret only in the fragment (never sent over the network). Mirrors protocol.ts buildPairUrl. */
        fun url(ip: String, port: Int, sessionId: String, secret: ByteArray): String =
            "http://$ip:$port/p/$sessionId/#k=${PairingCrypto.b64url(secret)}"
    }
}

/** The configuration the phone may send. Mirrors protocol.ts validateForm / parsePayload. */
object PairingPayload {
    const val MAX_NAME = 60
    const val MAX_URL = 2048
    const val MAX_USER = 256
    const val MAX_PASSWORD = 256

    private fun httpUrl(v: String, allowNoScheme: Boolean): Boolean {
        if (v.isEmpty() || v.any { it.isWhitespace() }) return false
        val s = if (allowNoScheme && !Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(v)) "http://$v" else v
        return runCatching {
            val u = java.net.URI(s)
            (u.scheme.equals("http", true) || u.scheme.equals("https", true)) && !u.host.isNullOrEmpty()
        }.getOrDefault(false)
    }

    /** A clean copy with only the allowed fields, or null. */
    fun validate(p: JSONObject?): JSONObject? {
        if (p == null) return null
        val name = p.optString("name").trim().ifEmpty { "A minha lista" }
        if (name.length > MAX_NAME) return null
        return when (p.optString("type")) {
            "xtream" -> {
                val server = p.optString("server").trim()
                val user = p.optString("username").trim()
                val password = p.optString("password")
                if (server.length > MAX_URL || !httpUrl(server, true)) return null
                if (user.isEmpty() || user.length > MAX_USER || password.isEmpty() || password.length > MAX_PASSWORD) return null
                JSONObject().put("type", "xtream").put("name", name).put("server", server).put("username", user).put("password", password)
            }
            "m3u-url" -> {
                val url = p.optString("url").trim()
                if (url.length > MAX_URL || !httpUrl(url, false)) return null
                JSONObject().put("type", "m3u-url").put("name", name).put("url", url)
            }
            else -> null
        }
    }
}
