package app.nexus.player

import org.json.JSONObject

/** Decoder order. AUTO = Media3's default order (hardware first on most devices). */
enum class DecoderPreference {
    AUTO, HARDWARE, SOFTWARE;

    /** The preference to fall back to after repeated decoder failures. */
    fun fallback(): DecoderPreference = if (this == SOFTWARE) HARDWARE else SOFTWARE
}

/** Picture size: AUTO = fill when the shapes match, else letterbox (AspectLogic); FIT = letterbox, FILL = crop to fill, STRETCH = distort to fill. */
enum class AspectPref { AUTO, FIT, FILL, STRETCH }

/** "Open in another app": ASK = confirm each time, DIRECT = no confirmation (opted in), OFF = button hidden. */
enum class ExternalPlayerMode { ASK, DIRECT, OFF }

/** Media3 DefaultLoadControl durations. rebufferMs ≤ minMs and playbackMs ≤ minMs, as Media3 requires. */
data class BufferMs(val minMs: Int, val maxMs: Int, val playbackMs: Int, val rebufferMs: Int) {
    companion object {
        const val MIN_LOW = 2_000
        const val MIN_HIGH = 60_000
        const val MAX_HIGH = 120_000
        const val PLAYBACK_LOW = 500
        const val PLAYBACK_HIGH = 10_000

        /** Built-in defaults when the viewer chose "Auto". */
        val LIVE_DEFAULT get() = StartupLogic.LIVE_FAST
        val VOD_DEFAULT get() = StartupLogic.VOD_FAST

        /** Validated custom values (null when outside the allowed ranges). */
        fun of(minMs: Int, maxMs: Int, playbackMs: Int): BufferMs? {
            if (minMs !in MIN_LOW..MIN_HIGH || maxMs !in minMs..MAX_HIGH || playbackMs !in PLAYBACK_LOW..PLAYBACK_HIGH) return null
            val playback = playbackMs.coerceAtMost(minMs)
            return BufferMs(minMs, maxMs, playback, (playback * 2).coerceIn(playback, minMs))
        }
    }
}

/**
 * Player settings sent by the web app with each play request (apps/mobile/src/state/playerPrefs.ts),
 * validated again here: anything invalid falls back to the default instead of failing playback.
 */
data class PlayerPrefs(
    /** Null = built-in default for the content type. */
    val buffer: BufferMs? = null,
    val userAgent: String? = null,
    val headers: Map<String, String> = emptyMap(),
    val decoder: DecoderPreference = DecoderPreference.AUTO,
    val audioLanguage: String? = null,
    val subtitleLanguage: String? = null,
    val subtitles: Boolean = true,
    val aspect: AspectPref = AspectPref.AUTO,
    val numberTimeoutMs: Long = 2_000,
    val externalPlayer: ExternalPlayerMode = ExternalPlayerMode.ASK,
    /** Match the display refresh rate to the video (only acted on when the device supports it). */
    val autoFrameRate: AutoFrameRate = AutoFrameRate.OFF,
) {
    fun bufferFor(live: Boolean): BufferMs = StartupLogic.loadControl(live, buffer)

    companion object {
        val DEFAULT = PlayerPrefs()
        const val MAX_HEADERS = 10
        /** Headers the network stack manages itself; never overridden. */
        private val RESERVED = setOf("host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization", "range")
        private val TOKEN = Regex("^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$")
        private val LANGUAGE = Regex("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$")

        fun isValidHeaderName(name: String) = TOKEN.matches(name) && name.lowercase() !in RESERVED
        fun isValidHeaderValue(value: String) = value.length <= 1024 && value.none { it == '\r' || it == '\n' || it == '\u0000' }

        fun parse(o: JSONObject?): PlayerPrefs {
            if (o == null) return DEFAULT
            val buffer = o.optJSONObject("buffer")?.let { b ->
                BufferMs.of(b.optInt("minMs", -1), b.optInt("maxMs", -1), b.optInt("playbackMs", -1))
            }
            val headers = LinkedHashMap<String, String>()
            o.optJSONObject("headers")?.let { h ->
                for (name in h.keys()) {
                    val value = h.optString(name, "")
                    if (headers.size < MAX_HEADERS && isValidHeaderName(name) && isValidHeaderValue(value)) headers[name] = value
                }
            }
            return PlayerPrefs(
                buffer = buffer,
                userAgent = o.optString("userAgent", "").trim().takeIf { it.isNotEmpty() && it.length <= 256 && isValidHeaderValue(it) },
                headers = headers,
                decoder = enumOr(o.optString("decoder"), DecoderPreference.AUTO),
                audioLanguage = o.optString("audioLanguage", "").takeIf { LANGUAGE.matches(it) },
                subtitleLanguage = o.optString("subtitleLanguage", "").takeIf { LANGUAGE.matches(it) },
                subtitles = o.optBoolean("subtitles", true),
                aspect = enumOr(o.optString("aspect"), AspectPref.AUTO),
                numberTimeoutMs = o.optLong("numberTimeoutMs", 2_000).coerceIn(1_000, 5_000),
                externalPlayer = enumOr(o.optString("externalPlayer"), ExternalPlayerMode.ASK),
                autoFrameRate = enumOr(o.optString("autoFrameRate"), AutoFrameRate.OFF),
            )
        }

        private inline fun <reified E : Enum<E>> enumOr(value: String, fallback: E): E =
            enumValues<E>().firstOrNull { it.name.equals(value, ignoreCase = true) } ?: fallback
    }
}

/** Supported app languages for native strings; null when the tag is not one of them. */
fun normalizeLocaleTag(tag: String?): String? {
    val t = tag?.trim()?.lowercase() ?: return null
    return when {
        t.startsWith("pt-br") -> "pt-BR"
        t.startsWith("pt") -> "pt-PT"
        t.startsWith("en") -> "en"
        t.startsWith("es") -> "es"
        else -> null
    }
}
