package app.nexus.player

import org.json.JSONObject
import java.util.Locale

/**
 * Faster live starts, pure decisions (JVM-tested, LiveStreamFormatTest).
 *
 * MPEG-TS instead of HLS for Xtream live channels in the native players (the full player and the Live TV preview, so a
 * preview is still handed over without loading again). The web app keeps the HLS address it imported
 * (".../live/<user>/<pass>/<id>.m3u8", which browsers can play); here the same channel is opened as ".../<id>.ts":
 * one HTTP response that the panel starts streaming at once, where HLS needs a playlist request, then a segment request,
 * and a panel that only lists a segment once it is complete (Xtream segments are often several seconds long).
 *
 * Safe fallback ([TsFallback]): a TS start that fails before its first frame (HTTP error, not a TS stream, nothing in
 * time) opens the channel's HLS address once, through the player's existing recovery path, without spending its
 * reconnect budget. What worked is remembered per channel by StreamInfoStore (final address and container), and a
 * server that refused TS while its HLS played ([TsHostMemory], twice) gets HLS straight away for a week.
 */
object LiveStreamFormat {
    /** The address Xtream panels give live channels in HLS (also in get.php?output=m3u8 playlists); nothing else matches. */
    private val XTREAM_LIVE_HLS = Regex("^(https?://[^/?#]+/live/[^/?#]+/[^/?#]+/\\d+)\\.m3u8$", RegexOption.IGNORE_CASE)

    /** "http://h:8080/live/u/p/123.m3u8" → "http://h:8080/live/u/p/123.ts"; null for any other address. */
    fun xtreamTsUrl(url: String): String? = XTREAM_LIVE_HLS.matchEntire(url.trim())?.let { "${it.groupValues[1]}.ts" }

    /** Scheme, optional user info, host (or [IPv6]) and port of an http(s) address. */
    private val AUTHORITY = Regex("^https?://(?:[^@/?#]*@)?(\\[[^\\]/?#]+\\]|[^:/?#@]+)(?::(\\d{1,5}))?(?:[/?#]|$)", RegexOption.IGNORE_CASE)

    /** "host:port" (lower case, the port only when there is one) of an http(s) address; null otherwise. */
    fun serverOf(url: String): String? {
        val m = AUTHORITY.find(url.trim()) ?: return null
        val host = m.groupValues[1].lowercase(Locale.ROOT)
        return if (m.groupValues[2].isNotEmpty()) "$host:${m.groupValues[2]}" else host
    }

    /** The bare host name of an http(s) address (for a DNS lookup); null otherwise. Never the path, user or password. */
    fun hostOf(url: String): String? =
        AUTHORITY.find(url.trim())?.groupValues?.get(1)?.lowercase(Locale.ROOT)?.removePrefix("[")?.removeSuffix("]")?.takeIf { it.isNotEmpty() }

    private val LIVE_TS = Regex("^https?://[^/?#]+/live/[^?#]+\\.ts(?:[?#].*)?$", RegexOption.IGNORE_CASE)

    /** An Xtream live channel opened as TS (the address built here, or its final address after redirects). */
    fun isLiveTsAddress(url: String): Boolean = LIVE_TS.matches(url)

    /** A TS start that failed this way says the panel does not serve TS (not a passing network problem). */
    fun isRefusal(cause: PlaybackCause): Boolean =
        cause == PlaybackCause.ACCESS_DENIED || cause == PlaybackCause.NOT_FOUND || cause == PlaybackCause.UNSUPPORTED || cause == PlaybackCause.BAD_MANIFEST

    /** Failures after which the HLS address is worth trying (a decoder problem would be the same in HLS). */
    fun fallsBack(cause: PlaybackCause): Boolean = cause != PlaybackCause.DECODER && cause != PlaybackCause.BEHIND_LIVE_WINDOW
}

/** What a channel's first frame tells about TS on its server. */
data class TsOutcome(val server: String, val refused: Boolean)

/**
 * TS → HLS fallback of one player (full player or preview): which address an opening uses and what to do when it fails.
 * One instance per player; not thread-safe (main thread).
 */
class TsFallback {
    /** Item opening on its TS address, and that address's server. */
    private var tsKey: String? = null
    private var tsServer: String? = null
    /** Item that went back to HLS for the rest of this opening, and the server whose TS it refused (if refused). */
    private var hlsKey: String? = null
    private var refusedServer: String? = null

    /**
     * The address to open item [key] with: the TS form of an Xtream live HLS address when [enabled] (live, not catch-up,
     * no remembered address, server not known to refuse TS) and this opening has not gone back to HLS; else [url].
     */
    fun addressFor(key: String, url: String, enabled: Boolean): String {
        if (hlsKey != key) { hlsKey = null; refusedServer = null }
        tsKey = null
        tsServer = null
        if (!enabled || hlsKey == key) return url
        val ts = LiveStreamFormat.xtreamTsUrl(url) ?: return url
        tsKey = key
        tsServer = LiveStreamFormat.serverOf(ts)
        return ts
    }

    /** A player handed over (preview → full player) that is already opening item [key] at [playingUrl]. */
    fun adopted(key: String, originalUrl: String, playingUrl: String?) {
        tsKey = null
        tsServer = null
        val ts = LiveStreamFormat.xtreamTsUrl(originalUrl)
        if (ts != null && playingUrl == ts) { tsKey = key; tsServer = LiveStreamFormat.serverOf(ts) }
    }

    /**
     * The opening of [key] failed with [cause]: true when it was on TS, before its first frame, so its HLS address should
     * be opened now (once per opening).
     */
    fun onFailure(key: String, cause: PlaybackCause, firstFrameShown: Boolean, offline: Boolean): Boolean {
        if (tsKey != key || firstFrameShown || offline || !LiveStreamFormat.fallsBack(cause)) return false
        hlsKey = key
        refusedServer = if (LiveStreamFormat.isRefusal(cause)) tsServer else null
        tsKey = null
        tsServer = null
        return true
    }

    /** First frame of [key]: TS played on its server, or HLS played after the server refused TS; null otherwise. */
    fun onFirstFrame(key: String): TsOutcome? {
        if (tsKey == key) {
            val server = tsServer
            tsKey = null
            tsServer = null
            return server?.let { TsOutcome(it, refused = false) }
        }
        if (hlsKey == key) {
            val server = refusedServer
            refusedServer = null
            return server?.let { TsOutcome(it, refused = true) }
        }
        return null
    }

    fun cancel() { tsKey = null; tsServer = null; hlsKey = null; refusedServer = null }
}

/**
 * Servers that refused TS while their HLS played. After [REFUSALS] such openings (a single one can be a passing "too many
 * connections" answer) the server gets HLS straight away, for [TTL_MS]; a TS start that plays there clears it.
 * Persisted as JSON {server: {n, t}}; at most [CAPACITY] servers.
 */
class TsHostMemory private constructor(private val entries: LinkedHashMap<String, Pair<Int, Long>>) {
    constructor() : this(LinkedHashMap())

    fun refusesTs(server: String?, now: Long): Boolean {
        val e = entries[server ?: return false] ?: return false
        if (now - e.second > TTL_MS || e.second > now + TTL_MS) { entries.remove(server); return false }
        return e.first >= REFUSALS
    }

    fun record(outcome: TsOutcome, now: Long) {
        if (!outcome.refused) { entries.remove(outcome.server); return }
        val n = (entries.remove(outcome.server)?.first ?: 0) + 1
        entries[outcome.server] = n to now
        while (entries.size > CAPACITY) entries.remove(entries.keys.first())
    }

    fun serialize(): String = JSONObject().apply { for ((k, v) in entries) put(k, JSONObject().put("n", v.first).put("t", v.second)) }.toString()

    companion object {
        const val REFUSALS = 2
        const val TTL_MS = 7L * 24 * 60 * 60 * 1000
        const val CAPACITY = 50

        fun parse(json: String?): TsHostMemory {
            val o = runCatching { JSONObject(json ?: return TsHostMemory()) }.getOrNull() ?: return TsHostMemory()
            val map = LinkedHashMap<String, Pair<Int, Long>>()
            for (k in o.keys()) {
                val e = o.optJSONObject(k) ?: continue
                val n = e.optInt("n", 0)
                if (k.isNotEmpty() && k.length <= 300 && n > 0) map[k] = n to e.optLong("t", 0L)
                if (map.size >= CAPACITY) break
            }
            return TsHostMemory(map)
        }
    }
}

/**
 * DNS pre-resolution of the servers a start will connect to, when a channel or a film is about to be played (focus, a
 * preview, a details page). Only name lookups: it never opens, HEADs or GETs a stream address (Xtream accounts often allow
 * a single connection). The same host is not looked up again within [minIntervalMs]. Thread-safe.
 */
class DnsPrewarm(private val minIntervalMs: Long = 60_000, private val capacity: Int = 64) {
    private val last = LinkedHashMap<String, Long>()

    /** Host names (never addresses with paths or credentials) to look up now for these stream addresses. */
    @Synchronized
    fun hostsToResolve(urls: List<String?>, now: Long): List<String> {
        val out = ArrayList<String>()
        for (url in urls) {
            val host = url?.let { LiveStreamFormat.hostOf(it) } ?: continue
            if (host in out || isLiteralAddress(host)) continue
            val at = last[host]
            if (at != null && now - at in 0 until minIntervalMs) continue
            last.remove(host)
            last[host] = now
            while (last.size > capacity) last.remove(last.keys.first())
            out += host
        }
        return out
    }

    /** Looks the hosts up with [resolve] (e.g. InetAddress.getAllByName); failures are ignored. */
    fun run(urls: List<String?>, now: Long, resolve: (String) -> Unit) {
        for (h in hostsToResolve(urls, now)) runCatching { resolve(h) }
    }

    private fun isLiteralAddress(host: String) = host.contains(':') || Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(host)
}
