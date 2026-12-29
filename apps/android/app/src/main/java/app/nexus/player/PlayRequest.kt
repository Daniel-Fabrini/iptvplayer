package app.nexus.player

import org.json.JSONObject

/** One version of a channel ("FHD", "HD²", "Alternativa 2"). Mirror of `NativeVariant` in apps/mobile/src/native/bridge.ts. */
data class PlayVariant(
    val key: String,
    /** The version's own channel name, e.g. "ESPN FHD²". */
    val title: String,
    val url: String,
    /** Short label, already translated by the web app. */
    val label: String,
)

/** Mirror of `NativePlayItem` in apps/mobile/src/native/bridge.ts. */
data class PlayItem(
    val key: String,
    val title: String,
    val url: String,
    val number: Int?,
    /** Channel logo (http/https only), shown next to the title. */
    val logo: String? = null,
    /** Short guide (now, next, later) built by the web app from the EPG; empty when there is none. */
    val programmes: List<GuideProgramme> = emptyList(),
    /**
     * The channel's versions for the "Quality" list (2+, this item's own key among them), only ones the viewer may
     * play; empty when the channel has a single version.
     */
    val variants: List<PlayVariant> = emptyList(),
    /** The web app's variant group id, sent back with a choice so it is remembered (null without versions). */
    val variantGroup: String? = null,
    /** The versions' keys in the order they are opened (default first; see [fallbackOrder]); empty = list order. */
    val variantOrder: List<String> = emptyList(),
    /** VOD: the line under the title (the language version, "Dublado", "Legendado"…, already translated). */
    val detail: String? = null,
    /** VOD: what to search on OpenSubtitles.com ("Procurar legendas online"); null when the web app sent nothing. */
    val subtitleSearch: SubtitleSearch? = null,
)

/** The versions' keys in the order they are tried when one does not start: the web app's order, then any it left out. */
fun PlayItem.fallbackOrder(): List<String> {
    val keys = variants.map { it.key }
    val ordered = variantOrder.filter { it in keys }.distinct()
    return ordered + keys.filter { it !in ordered }
}

/** The same channel playing another of its versions: its key, name and address; number, logo, guide and versions stay. */
fun PlayItem.withVariant(v: PlayVariant): PlayItem = copy(key = v.key, title = v.title.ifBlank { title }, url = v.url)

/** Position of the version being played in [PlayItem.variants], or -1. */
fun PlayItem.currentVariantIndex(): Int = variants.indexOfFirst { it.key == key }

/** The version after the one being played (wrapping), for "Try another quality"; null without versions. */
fun PlayItem.nextVariant(): PlayVariant? {
    if (variants.size < 2) return null
    val i = currentVariantIndex()
    return variants[(i + 1) % variants.size].takeIf { it.key != key }
}

/** The request with item [index] playing version [v] (the zap path then plays it like any channel change). */
fun PlayRequest.withVariantAt(index: Int, v: PlayVariant): PlayRequest {
    val item = items.getOrNull(index) ?: return this
    if (item.variants.none { it.key == v.key }) return this
    return copy(items = items.toMutableList().also { it[index] = item.withVariant(v) })
}

/** Mirror of `NativePlayRequest` in apps/mobile/src/native/bridge.ts. */
data class PlayRequest(
    val live: Boolean,
    val index: Int,
    val items: List<PlayItem>,
    val startAtSec: Double?,
    val userAgent: String?,
    val referrer: String?,
    /** What the viewer was browsing, e.g. "Brazil · News" (channel panel heading). */
    val listName: String? = null,
    val prefs: PlayerPrefs = PlayerPrefs.DEFAULT,
    /** Episodes: play the next item when one ends (5-second countdown, cancellable). */
    val autoNext: Boolean = false,
    /** App language at the time of the request (fallback when setLocale was never called). */
    val locale: String? = null,
    /** A programme from the provider's archive (catch-up): failures are explained as archive failures. */
    val catchup: Boolean = false,
    /** Episodes: the series and its remembered audio / subtitle choice (TrackMemory). */
    val series: SeriesTracks? = null,
    /** Incognito in the web app: no progress / zap / track events are queued and no stream info is remembered. */
    val incognito: Boolean = false,
) {
    companion object {
        /** Requests larger than this are refused (10k-channel lists are windowed by the web app first). */
        const val MAX_CHARS = 4_000_000
        const val MAX_ITEMS = 1_001
        const val MAX_PROGRAMMES = 12
        const val MAX_VARIANTS = 16

        /** Parses and validates a request from the WebView. Only http(s) stream URLs are accepted. */
        fun parse(json: String): PlayRequest {
            require(json.length <= MAX_CHARS) { "Request too large" }
            val o = JSONObject(json)
            val arr = o.getJSONArray("items")
            require(arr.length() <= MAX_ITEMS) { "Too many items" }
            // A malformed neighbour (missing key/url) is skipped instead of rejecting the whole list.
            val all = (0 until arr.length()).map { i ->
                runCatching { parseItem(arr.getJSONObject(i)) }.getOrNull()
            }
            // The requested item itself must be valid and playable; never fall back to a neighbour silently.
            val current = all.getOrNull(o.optInt("index", 0)) ?: throw IllegalArgumentException("Invalid requested item")
            require(isAllowedUrl(current.url)) { "Unsupported stream URL" }
            val items = all.filterNotNull().filter { isAllowedUrl(it.url) }
            val index = items.indexOf(current)
            return PlayRequest(
                live = o.optBoolean("live", true),
                index = index,
                items = items,
                startAtSec = if (o.has("startAt") && !o.isNull("startAt")) o.getDouble("startAt") else null,
                userAgent = o.optString("userAgent").ifBlank { null },
                referrer = o.optString("referrer").ifBlank { null },
                listName = o.optString("listName").ifBlank { null },
                prefs = PlayerPrefs.parse(o.optJSONObject("prefs")),
                autoNext = o.optBoolean("autoNext", false),
                locale = normalizeLocaleTag(o.optString("locale")),
                catchup = o.optBoolean("catchup", false),
                series = SeriesTracks.parse(o.optJSONObject("series")),
                incognito = o.optBoolean("incognito", false),
            )
        }

        private fun parseItem(it: JSONObject): PlayItem {
            val key = it.getString("key")
            val variants = parseVariants(it.optJSONArray("variants"), key)
            return PlayItem(
                key = key,
                title = it.optString("title", ""),
                url = it.getString("url"),
                number = if (it.has("number") && !it.isNull("number")) it.getInt("number") else null,
                logo = it.optString("logo", "").takeIf { l -> isAllowedUrl(l) },
                programmes = parseProgrammes(it.optJSONArray("programmes")),
                variants = variants,
                variantGroup = if (variants.isEmpty()) null else it.optString("variantGroup", "").take(1024).ifBlank { null },
                variantOrder = if (variants.isEmpty()) emptyList() else parseKeys(it.optJSONArray("variantOrder")),
                detail = it.optString("detail", "").trim().take(80).ifBlank { null },
                subtitleSearch = runCatching { SubtitleSearch.parse(it.optJSONObject("subtitleSearch")) }.getOrNull(),
            )
        }

        private fun parseKeys(arr: org.json.JSONArray?): List<String> {
            if (arr == null) return emptyList()
            return (0 until minOf(arr.length(), MAX_VARIANTS)).mapNotNull { i -> arr.optString(i, "").takeIf { k -> k.isNotBlank() && k.length <= 2048 } }
        }

        /**
         * A channel's versions: valid http(s) entries only, one per key, at most [MAX_VARIANTS]. Kept only when at least
         * two remain and the item's own key is one of them (otherwise "Quality" would have nothing to switch between).
         */
        private fun parseVariants(arr: org.json.JSONArray?, ownKey: String): List<PlayVariant> {
            if (arr == null) return emptyList()
            val out = ArrayList<PlayVariant>()
            for (i in 0 until arr.length()) {
                val v = arr.optJSONObject(i) ?: continue
                val key = v.optString("key", "")
                val url = v.optString("url", "")
                if (key.isBlank() || key.length > 2048 || !isAllowedUrl(url) || out.any { it.key == key }) continue
                val title = v.optString("title", "").trim().take(200)
                val label = v.optString("label", "").trim().take(40).ifBlank { title }
                if (label.isEmpty()) continue
                out += PlayVariant(key, title, url, label)
                if (out.size >= MAX_VARIANTS) break
            }
            return if (out.size >= 2 && out.any { it.key == ownKey }) out else emptyList()
        }

        private fun parseProgrammes(arr: org.json.JSONArray?): List<GuideProgramme> {
            if (arr == null) return emptyList()
            val out = ArrayList<GuideProgramme>()
            for (i in 0 until arr.length()) {
                val p = arr.optJSONObject(i) ?: continue
                val title = p.optString("title", "").trim()
                val start = p.optLong("start", -1)
                val stop = p.optLong("stop", -1)
                if (title.isEmpty() || start <= 0 || stop <= start) continue
                out += GuideProgramme(title.take(200), start, stop)
                if (out.size >= MAX_PROGRAMMES) break
            }
            return out.sortedBy { it.start }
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

/** What the player should do after a stream failure. */
enum class FailureKind {
    /** Transient (network, timeout, 5xx): retry with backoff. */
    RETRY,
    /** 401 / 403: credentials expired, account disabled or connection limit reached. */
    ACCESS_DENIED,
    /** 404 / 410: the provider no longer serves this channel. */
    NOT_FOUND,
    /** Container or codec this device cannot play. */
    UNSUPPORTED,
}

/** Classifies an HTTP status from the stream (null when the failure was not an HTTP status). */
fun classifyHttpStatus(status: Int?): FailureKind = when (status) {
    401, 403 -> FailureKind.ACCESS_DENIED
    404, 410 -> FailureKind.NOT_FOUND
    else -> FailureKind.RETRY
}

/** Index to resume at after the activity comes back, clamped to the playlist. */
fun resumeIndex(saved: Int?, fallback: Int, size: Int): Int = (saved ?: fallback).coerceIn(0, (size - 1).coerceAtLeast(0))
