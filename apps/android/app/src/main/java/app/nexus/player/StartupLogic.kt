package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject

/**
 * Faster stream start: pure decisions (no Android types), unit-tested on the JVM.
 * - [StartupLogic.loadControl]: buffer durations for the full player and the Live TV preview.
 * - [ExpiringLru]: small persisted LRU with a TTL (stream info, per-channel aspect override).
 * - [StreamInfo]: what the last successful start of a channel resolved (final URL after redirects, container).
 */
object StartupLogic {
    /**
     * Built-in live start: playback starts once 1 s is buffered (Media3's default is 2.5 s) and resumes after a
     * rebuffer at 2 s, while the 15–50 s target keeps the stream as resilient once running. VOD keeps a bit more
     * (files are usually on slower CDNs with seeking) but still below Media3's 2.5 / 5 s. A custom buffer chosen in
     * Settings always wins.
     */
    val LIVE_FAST = BufferMs(15_000, 50_000, 1_000, 2_000)
    val VOD_FAST = BufferMs(25_000, 60_000, 1_500, 3_000)

    fun loadControl(live: Boolean, custom: BufferMs?): BufferMs = custom ?: if (live) LIVE_FAST else VOD_FAST

    /** Logcat line for one start; URLs are never logged. */
    fun startLine(kind: String, live: Boolean, tapToPrepareMs: Long, prepareToFrameMs: Long, cached: Boolean): String =
        "kind=$kind type=${if (live) "live" else "vod"} tap→prepare=${tapToPrepareMs}ms prepare→firstFrame=${prepareToFrameMs}ms " +
            "total=${tapToPrepareMs + prepareToFrameMs}ms cachedInfo=$cached"
}

/** Resolved stream info of one channel / item; [kind] is a [StreamKind] name. */
data class StreamInfo(val finalUrl: String, val kind: StreamKind) {
    val mimeType: String? get() = when (kind) {
        StreamKind.HLS -> "application/x-mpegURL"
        StreamKind.DASH -> "application/dash+xml"
        StreamKind.PROGRESSIVE -> null
    }

    fun toJson(): JSONObject = JSONObject().put("u", finalUrl).put("k", kind.name)

    companion object {
        fun parse(o: JSONObject?): StreamInfo? {
            if (o == null) return null
            val u = o.optString("u", "").takeIf { it.startsWith("http://") || it.startsWith("https://") } ?: return null
            val k = StreamKind.values().firstOrNull { it.name == o.optString("k") } ?: return null
            return StreamInfo(u, k)
        }

        /** Cache key: the item and the URL it was requested with (a playlist refresh with new URLs misses). */
        fun keyOf(itemKey: String, url: String): String = "$itemKey|${url.hashCode()}"
    }
}

/**
 * Insertion/access-ordered LRU with a per-entry TTL. Values are JSON so the whole map persists as one string.
 * Not thread-safe: used on the main thread only.
 */
class ExpiringLru(val capacity: Int, val ttlMs: Long) {
    private val map = LinkedHashMap<String, Pair<Long, JSONObject>>(16, 0.75f, true)

    val size: Int get() = map.size

    fun get(key: String, now: Long): JSONObject? {
        val e = map[key] ?: return null
        if (ttlMs > 0 && now - e.first > ttlMs) { map.remove(key); return null }
        return e.second
    }

    fun put(key: String, value: JSONObject, now: Long) {
        map.remove(key)
        map[key] = now to value
        while (map.size > capacity) map.remove(map.keys.first())
    }

    fun remove(key: String): Boolean = map.remove(key) != null

    fun serialize(now: Long): String {
        val arr = JSONArray()
        for ((k, e) in map) if (ttlMs <= 0 || now - e.first <= ttlMs) arr.put(JSONObject().put("k", k).put("t", e.first).put("v", e.second))
        return arr.toString()
    }

    companion object {
        fun parse(json: String?, capacity: Int, ttlMs: Long, now: Long): ExpiringLru {
            val lru = ExpiringLru(capacity, ttlMs)
            val arr = runCatching { JSONArray(json ?: return lru) }.getOrNull() ?: return lru
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val k = o.optString("k", "").takeIf { it.isNotEmpty() } ?: continue
                val t = o.optLong("t", 0L)
                val v = o.optJSONObject("v") ?: continue
                if (ttlMs > 0 && (now - t > ttlMs || t > now + ttlMs)) continue
                lru.map.remove(k)
                lru.map[k] = t to v
                while (lru.map.size > capacity) lru.map.remove(lru.map.keys.first())
            }
            return lru
        }
    }
}
