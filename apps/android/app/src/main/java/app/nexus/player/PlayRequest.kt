package app.nexus.player

import org.json.JSONObject

/** Mirror of `NativePlayRequest` in apps/mobile/src/native/bridge.ts. */
data class PlayItem(val key: String, val title: String, val url: String, val number: Int?)

data class PlayRequest(
    val live: Boolean,
    val index: Int,
    val items: List<PlayItem>,
    val startAtSec: Double?,
    val userAgent: String?,
    val referrer: String?,
) {
    companion object {
        /** Parses and validates a request from the WebView. Only http(s) stream URLs are accepted. */
        fun parse(json: String): PlayRequest {
            val o = JSONObject(json)
            val arr = o.getJSONArray("items")
            val items = (0 until arr.length()).map { i ->
                val it = arr.getJSONObject(i)
                PlayItem(
                    key = it.getString("key"),
                    title = it.optString("title", ""),
                    url = it.getString("url"),
                    number = if (it.has("number") && !it.isNull("number")) it.getInt("number") else null,
                )
            }.filter { isAllowedUrl(it.url) }
            require(items.isNotEmpty()) { "No playable items" }
            val index = o.optInt("index", 0).coerceIn(0, items.size - 1)
            return PlayRequest(
                live = o.optBoolean("live", true),
                index = index,
                items = items,
                startAtSec = if (o.has("startAt") && !o.isNull("startAt")) o.getDouble("startAt") else null,
                userAgent = o.optString("userAgent").ifBlank { null },
                referrer = o.optString("referrer").ifBlank { null },
            )
        }

        fun isAllowedUrl(url: String): Boolean = url.startsWith("https://", true) || url.startsWith("http://", true)
    }
}

enum class StreamKind { HLS, DASH, PROGRESSIVE }

/** Container guess from the URL, mirroring packages/core/src/stream.ts (query string ignored). */
fun detectStreamKind(url: String): StreamKind {
    val path = url.substringBefore('#').substringBefore('?').lowercase()
    return when {
        path.endsWith(".m3u8") || path.endsWith(".m3u") || url.contains("output=m3u8", true) -> StreamKind.HLS
        path.endsWith(".mpd") -> StreamKind.DASH
        // .ts, .mp4, .mkv, .webm, .mp3, .aac and extensionless provider URLs: ExoPlayer sniffs the container.
        else -> StreamKind.PROGRESSIVE
    }
}

/** Reconnection policy: exponential backoff, capped attempts (same shape as packages/core/src/recovery.ts). */
class RetryPolicy(private val maxAttempts: Int = 4, private val baseMs: Long = 1_000, private val capMs: Long = 8_000) {
    var attempts = 0
        private set
    val max get() = maxAttempts

    /** Delay before the next attempt, or null when the policy is exhausted. */
    fun next(): Long? {
        if (attempts >= maxAttempts) return null
        val d = (baseMs shl attempts).coerceAtMost(capMs)
        attempts++
        return d
    }

    fun reset() { attempts = 0 }
}

/** Removes credentials from a URL before it is logged or shown ("http://u:p@h/live/u/p/1.ts" → "h"). */
fun redactHost(url: String): String =
    url.substringAfter("://").substringBefore('/').substringBefore('?').substringAfter('@')

/** Resolves a redirect Location against the current URL; only http(s) targets are followed. */
fun resolveRedirect(current: String, location: String?): String? {
    if (location.isNullOrBlank()) return null
    val next = runCatching { java.net.URL(java.net.URL(current), location).toString() }.getOrNull() ?: return null
    return if (PlayRequest.isAllowedUrl(next)) next else null
}
