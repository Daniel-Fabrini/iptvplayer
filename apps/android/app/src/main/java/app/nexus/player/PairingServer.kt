package app.nexus.player

import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * LAN server for "Configurar através do telemóvel" (docs/qr-onboarding.md). Plain java.net (no
 * Android classes) so the JVM tests run it on localhost. It serves exactly one session:
 *
 *   GET  /p/<id>            → 301 to /p/<id>/  (the browser keeps the #k=… fragment)
 *   GET  /p/<id>/           → the phone page (pair.html)        GET /p/<id>/assets/<file> → its scripts/styles
 *   POST /p/<id>/hello      → sealed "hello" (phone opened the page)
 *   POST /p/<id>/submit     → sealed configuration
 *   GET  /p/<id>/status     → {"state": …, "result": …}
 *
 * Unknown session → 404; expired/burned/closed → 410. Bodies ≤ 64 KB, rate limited per client, nothing
 * about requests is logged. Stops by itself on expiry, on a burned session and shortly after success.
 */
class PairingServer(
    private val session: PairingSession,
    private val assets: Assets,
    private val listener: Listener,
    private val clock: () -> Long = System::currentTimeMillis,
    private val lingerMs: Long = LINGER_MS,
) {
    /** Bundled files (assets/www in the app). Null when absent. */
    fun interface Assets { fun read(path: String): ByteArray? }

    /** Called on server threads. */
    interface Listener {
        fun onConnected(sessionId: String, code: String)
        fun onPayload(sessionId: String, payloadJson: String)
        fun onExpired(sessionId: String)
        fun onError(sessionId: String, code: String)
    }

    private var socket: ServerSocket? = null
    private var pool: ExecutorService? = null
    @Volatile private var running = false
    @Volatile private var stopAt = Long.MAX_VALUE
    private val hits = HashMap<String, ArrayDeque<Long>>()
    /** Accepted connections, closed on stop so no phone request is left hanging. */
    private val clients = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<Socket, Boolean>())

    val port: Int get() = socket?.localPort ?: -1
    val isRunning: Boolean get() = running

    /** Binds to [address]:[port] (0 = any free port). Throws when the port cannot be bound. */
    fun start(address: InetAddress, port: Int) {
        val s = ServerSocket()
        s.reuseAddress = true
        s.bind(InetSocketAddress(address, port), BACKLOG)
        s.soTimeout = 500 // wake up to check expiry
        socket = s
        pool = Executors.newFixedThreadPool(WORKERS)
        running = true
        Thread({ acceptLoop(s) }, "nexus-pairing").apply { isDaemon = true }.start()
    }

    fun stop() {
        running = false
        session.close()
        runCatching { socket?.close() }
        pool?.shutdownNow()
        clients.forEach { runCatching { it.close() } }
        clients.clear()
        runCatching { pool?.awaitTermination(1, TimeUnit.SECONDS) }
    }

    /** TV verdict after an import attempt. Success stops the server once the phone had time to read it. */
    fun report(ok: Boolean, resultKey: String): Boolean {
        val r = session.report(ok, resultKey)
        if (r && ok) stopAt = clock() + lingerMs
        return r
    }

    private fun acceptLoop(s: ServerSocket) {
        while (running) {
            session.checkExpiry()
            if (session.state == PairingSession.State.EXPIRED) { listener.onExpired(session.id); stop(); return }
            if (clock() >= stopAt) { stop(); return }
            val client = try { s.accept() } catch (_: SocketTimeoutException) { continue } catch (_: Exception) { break }
            val p = pool
            if (p == null || p.isShutdown || !running) { runCatching { client.close() }; break }
            clients.add(client)
            runCatching { p.execute { handle(client) } }.onFailure { runCatching { client.close() } }
        }
        running = false
    }

    private fun limited(ip: String): Boolean = synchronized(hits) {
        val now = clock()
        val q = hits.getOrPut(ip) { ArrayDeque() }
        while (q.isNotEmpty() && now - q.first() > RATE_WINDOW_MS) q.removeFirst()
        if (q.size >= RATE_MAX) return true
        q.addLast(now)
        false
    }

    private fun handle(client: Socket) {
        try { handleOne(client) } finally { clients.remove(client) }
    }

    private fun handleOne(client: Socket) {
        client.use { c ->
            runCatching {
                c.soTimeout = READ_TIMEOUT_MS
                val out = c.getOutputStream()
                val req = try { PairingHttp.read(c.getInputStream()) } catch (e: PairingHttp.HttpError) {
                    PairingHttp.write(out, e.status, null, ByteArray(0)); return
                }
                if (limited(c.inetAddress.hostAddress ?: "?")) { PairingHttp.write(out, 429, null, ByteArray(0), mapOf("Retry-After" to "5")); return }
                respond(req, out)
            }
        }
    }

    private fun json(out: java.io.OutputStream, status: Int, body: String) =
        PairingHttp.write(out, status, PairingHttp.contentType("x.json"), body.toByteArray(Charsets.UTF_8))

    private fun respond(req: PairingHttp.Request, out: java.io.OutputStream) {
        val route = PairingHttp.route(req.method, req.path)
        val sid = when (route) {
            is PairingHttp.Route.Redirect -> route.sessionId
            is PairingHttp.Route.Page -> route.sessionId
            is PairingHttp.Route.Asset -> route.sessionId
            is PairingHttp.Route.Hello -> route.sessionId
            is PairingHttp.Route.Submit -> route.sessionId
            is PairingHttp.Route.Status -> route.sessionId
            PairingHttp.Route.NotFound -> return PairingHttp.write(out, 404, null, ByteArray(0))
            PairingHttp.Route.MethodNotAllowed -> return PairingHttp.write(out, 405, null, ByteArray(0))
        }
        if (sid != session.id) return PairingHttp.write(out, 404, null, ByteArray(0))
        val head = req.method == "HEAD"
        // The result stays readable after success so the phone can say "Configuração enviada".
        if (route is PairingHttp.Route.Status) return json(out, if (session.state == PairingSession.State.EXPIRED || session.state == PairingSession.State.BURNED || session.state == PairingSession.State.CLOSED) 410 else 200, session.statusJson())
        session.checkExpiry()
        if (!session.isOpen) return PairingHttp.write(out, 410, null, ByteArray(0))
        when (route) {
            is PairingHttp.Route.Redirect -> PairingHttp.write(out, 301, null, ByteArray(0), mapOf("Location" to "/p/$sid/"), head)
            is PairingHttp.Route.Page -> serve(out, "www/pair.html", head)
            is PairingHttp.Route.Asset -> serve(out, "www/assets/${route.name}", head)
            is PairingHttp.Route.Hello -> {
                val wasWaiting = session.state == PairingSession.State.WAITING
                when (session.hello(String(req.body, Charsets.UTF_8))) {
                    is PairingSession.Outcome.Accepted -> {
                        if (wasWaiting || session.state == PairingSession.State.CONNECTED) listener.onConnected(sid, session.code)
                        json(out, 200, session.statusJson())
                    }
                    else -> reject(out)
                }
            }
            is PairingHttp.Route.Submit -> when (val r = session.submit(String(req.body, Charsets.UTF_8))) {
                is PairingSession.Outcome.Accepted -> { listener.onPayload(sid, r.payload.toString()); json(out, 200, session.statusJson()) }
                PairingSession.Outcome.Busy -> json(out, 409, session.statusJson())
                else -> reject(out)
            }
            else -> PairingHttp.write(out, 404, null, ByteArray(0))
        }
    }

    private fun reject(out: java.io.OutputStream) {
        if (session.state == PairingSession.State.BURNED) {
            listener.onError(session.id, "burned")
            PairingHttp.write(out, 410, null, ByteArray(0))
            stopAt = 0 // closes on the next accept-loop pass
        } else if (!session.isOpen) {
            PairingHttp.write(out, 410, null, ByteArray(0))
        } else {
            PairingHttp.write(out, 403, null, ByteArray(0))
        }
    }

    private fun serve(out: java.io.OutputStream, path: String, head: Boolean) {
        val bytes = assets.read(path) ?: return PairingHttp.write(out, 404, null, ByteArray(0))
        PairingHttp.write(out, 200, PairingHttp.contentType(path), bytes, head = head)
    }

    companion object {
        const val PORT_MIN = 49152
        const val PORT_MAX = 65535
        const val WORKERS = 4
        const val BACKLOG = 16
        const val READ_TIMEOUT_MS = 5000
        const val RATE_WINDOW_MS = 10_000L
        const val RATE_MAX = 40
        const val LINGER_MS = 20_000L
    }
}
