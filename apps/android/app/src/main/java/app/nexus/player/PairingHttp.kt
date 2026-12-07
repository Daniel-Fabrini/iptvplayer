package app.nexus.player

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream

/**
 * Minimal HTTP/1.1 for the pairing server (pure JVM, unit-tested). One request per connection
 * (Connection: close), bounded header and body sizes, no chunked bodies, no keep-alive.
 */
object PairingHttp {
    const val MAX_HEADER = 8 * 1024
    const val MAX_BODY = 64 * 1024

    data class Request(val method: String, val path: String, val headers: Map<String, String>, val body: ByteArray)

    class HttpError(val status: Int) : Exception("HTTP $status")

    /** Reads one request. Throws [HttpError] (400, 405, 411, 413, 431) for anything outside the limits. */
    fun read(input: InputStream): Request {
        val head = ByteArrayOutputStream()
        var matched = 0
        while (matched < 4) {
            val b = input.read()
            if (b < 0) throw HttpError(400)
            head.write(b)
            if (head.size() > MAX_HEADER) throw HttpError(431)
            matched = when {
                b == '\r'.code && (matched == 0 || matched == 2) -> matched + 1
                b == '\n'.code && (matched == 1 || matched == 3) -> matched + 1
                b == '\r'.code -> 1
                else -> 0
            }
        }
        val lines = String(head.toByteArray(), Charsets.ISO_8859_1).split("\r\n")
        val parts = lines[0].split(' ')
        if (parts.size != 3 || !parts[2].startsWith("HTTP/1.")) throw HttpError(400)
        val method = parts[0]
        if (method != "GET" && method != "POST" && method != "HEAD") throw HttpError(405)
        val target = parts[1]
        if (!target.startsWith("/") || target.length > 512) throw HttpError(400)
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            if (line.isEmpty()) continue
            val i = line.indexOf(':')
            if (i <= 0) throw HttpError(400)
            headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
        }
        if (headers.containsKey("transfer-encoding")) throw HttpError(411)
        var body = ByteArray(0)
        if (method == "POST") {
            val len = headers["content-length"]?.toIntOrNull() ?: throw HttpError(411)
            if (len < 0) throw HttpError(400)
            if (len > MAX_BODY) throw HttpError(413)
            body = ByteArray(len)
            var off = 0
            while (off < len) {
                val n = input.read(body, off, len - off)
                if (n < 0) throw HttpError(400)
                off += n
            }
        }
        return Request(method, target.substringBefore('?').substringBefore('#'), headers, body)
    }

    sealed class Route {
        data class Redirect(val sessionId: String) : Route()
        data class Page(val sessionId: String) : Route()
        data class Asset(val sessionId: String, val name: String) : Route()
        data class Hello(val sessionId: String) : Route()
        data class Submit(val sessionId: String) : Route()
        data class Status(val sessionId: String) : Route()
        data object NotFound : Route()
        data object MethodNotAllowed : Route()
    }

    private val PATH = Regex("^/p/([A-Za-z0-9_-]{22})(/.*)?$")
    private val ASSET = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\\.(js|css|woff2|svg|png)$")

    fun route(method: String, path: String): Route {
        val m = PATH.matchEntire(path) ?: return Route.NotFound
        val sid = m.groupValues[1]
        val rest = m.groupValues[2]
        val get = method == "GET" || method == "HEAD"
        return when {
            rest.isEmpty() -> if (get) Route.Redirect(sid) else Route.MethodNotAllowed
            rest == "/" -> if (get) Route.Page(sid) else Route.MethodNotAllowed
            rest == "/status" -> if (get) Route.Status(sid) else Route.MethodNotAllowed
            rest == "/hello" -> if (method == "POST") Route.Hello(sid) else Route.MethodNotAllowed
            rest == "/submit" -> if (method == "POST") Route.Submit(sid) else Route.MethodNotAllowed
            rest.startsWith("/assets/") -> {
                val name = rest.removePrefix("/assets/")
                if (get && ASSET.matches(name) && !name.contains("..")) Route.Asset(sid, name) else Route.NotFound
            }
            else -> Route.NotFound
        }
    }

    fun contentType(name: String): String = when (name.substringAfterLast('.')) {
        "html" -> "text/html; charset=utf-8"
        "js" -> "text/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json" -> "application/json; charset=utf-8"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "woff2" -> "font/woff2"
        else -> "application/octet-stream"
    }

    /** Self-only page: scripts, styles and requests from this server only; never framed. */
    const val CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

    private val REASONS = mapOf(
        200 to "OK", 301 to "Moved Permanently", 400 to "Bad Request", 403 to "Forbidden", 404 to "Not Found",
        405 to "Method Not Allowed", 409 to "Conflict", 410 to "Gone", 411 to "Length Required", 413 to "Payload Too Large",
        429 to "Too Many Requests", 431 to "Request Header Fields Too Large", 500 to "Internal Server Error",
    )

    fun write(out: OutputStream, status: Int, type: String?, body: ByteArray, extra: Map<String, String> = emptyMap(), head: Boolean = false) {
        val sb = StringBuilder("HTTP/1.1 $status ${REASONS[status] ?: "Status"}\r\n")
        if (type != null) sb.append("Content-Type: $type\r\n")
        sb.append("Content-Length: ${body.size}\r\n")
        sb.append("Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n")
        sb.append("X-Frame-Options: DENY\r\nConnection: close\r\n")
        if (type?.startsWith("text/html") == true) sb.append("Content-Security-Policy: $CSP\r\n")
        for ((k, v) in extra) sb.append("$k: $v\r\n")
        sb.append("\r\n")
        out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
        if (!head) out.write(body)
        out.flush()
    }
}
