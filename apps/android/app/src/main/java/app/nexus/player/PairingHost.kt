package app.nexus.player

import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import org.json.JSONObject

/**
 * Android side of "Configurar através do telemóvel": owns the PairingServer while the pairing screen is
 * open (MainActivity stops it on onStop/onDestroy) and forwards its events to the page as
 * window.__nexusPairing(json). Credentials pass through only in memory and are never logged.
 */
class PairingHost(private val activity: MainActivity) : PairingServer.Listener {
    private var server: PairingServer? = null
    private var sessionId: String? = null

    @Synchronized fun start(): String {
        stopQuietly()
        val ip = when (val p = PairingNetwork.pick(candidates())) {
            is PairingNetwork.Pick.Address -> p.ip
            PairingNetwork.Pick.NoNetwork -> return error("no-network")
            PairingNetwork.Pick.NoIpv4 -> return error("no-ipv4")
        }
        val (session, secret) = PairingSession.create(System.currentTimeMillis())
        val assets = PairingServer.Assets { path -> runCatching { activity.assets.open(path).use { it.readBytes() } }.getOrNull() }
        val address = runCatching { InetAddress.getByName(ip) }.getOrNull() ?: return error("no-ipv4")
        val random = java.security.SecureRandom()
        repeat(PORT_ATTEMPTS) {
            val port = PairingServer.PORT_MIN + random.nextInt(PairingServer.PORT_MAX - PairingServer.PORT_MIN + 1)
            val s = PairingServer(session, assets, this)
            if (runCatching { s.start(address, port) }.isSuccess) {
                server = s
                sessionId = session.id
                val url = PairingSession.url(ip, port, session.id, secret)
                secret.fill(0)
                return JSONObject().put("sessionId", session.id).put("url", url).put("ip", ip).put("port", port)
                    .put("expiresAt", session.expiresAt).put("ssidAvailable", false).toString()
            }
        }
        secret.fill(0)
        return error("port")
    }

    @Synchronized fun stop(): Boolean { stopQuietly(); return true }

    /** The app is leaving the foreground: the phone page cannot reach a stopped TV anyway. */
    @Synchronized fun stopForBackground() {
        val id = sessionId ?: return
        if (server?.isRunning == true) { stopQuietly(); deliver(JSONObject().put("type", "error").put("sessionId", id).put("code", "stopped")) }
    }

    @Synchronized fun result(id: String?, ok: Boolean, key: String?): Boolean =
        id != null && id == sessionId && server?.report(ok, key ?: "other") == true

    private fun stopQuietly() { server?.stop(); server = null; sessionId = null }

    private fun error(code: String) = JSONObject().put("error", code).toString()

    private fun candidates(): List<PairingNetwork.Candidate> = runCatching {
        NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().flatMap { ni ->
            val up = runCatching { ni.isUp && !ni.isLoopback }.getOrDefault(false)
            ni.inetAddresses.toList().filterIsInstance<Inet4Address>().map { PairingNetwork.Candidate(ni.name, it.hostAddress ?: "", up) }
                .ifEmpty { listOf(PairingNetwork.Candidate(ni.name, "", up)) }
        }
    }.getOrDefault(emptyList())

    override fun onConnected(sessionId: String, code: String) =
        deliver(JSONObject().put("type", "connected").put("sessionId", sessionId).put("code", code))

    override fun onPayload(sessionId: String, payloadJson: String) =
        deliver(JSONObject().put("type", "payload").put("sessionId", sessionId).put("payload", JSONObject(payloadJson)))

    override fun onExpired(sessionId: String) = deliver(JSONObject().put("type", "expired").put("sessionId", sessionId))

    override fun onError(sessionId: String, code: String) =
        deliver(JSONObject().put("type", "error").put("sessionId", sessionId).put("code", code))

    private fun deliver(event: JSONObject) {
        val script = "window.__nexusPairing && window.__nexusPairing(${JSONObject.quote(event.toString())})"
        activity.runOnUiThread { activity.evaluateScript(script) }
    }

    private companion object { const val PORT_ATTEMPTS = 10 }
}
