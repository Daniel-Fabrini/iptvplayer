package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.TreeMap

/**
 * Online subtitles from OpenSubtitles.com (REST API v1) — the pure decisions, JVM-tested (OpenSubtitlesTest). Mirror of
 * packages/core/src/subtitles.ts, which decides what the web app sends with each film / episode (PlayItem.subtitleSearch):
 * the search parameters (TMDB id, else IMDb id, else the cleaned title + year; episodes: the series' id or title + season +
 * episode) and the viewer's languages in order. Here the request is built again from them, validated, in the form the
 * help centre asks for: every request with the `Api-Key` header and a "PIPO v<version>" User-Agent, GET parameters in
 * alphabetical order with lower-case values and "+" for spaces, the languages comma-separated in alphabetical order.
 *
 * API shapes relied on — NOT verified against the live service (no key during development: the search and the download
 * answer 403 without one). Taken from two clients' sources, which agree: the `opensubtitlescom` 0.1.5 Python package
 * (responses.py Subtitle / DownloadResponse, opensubtitles.py search / download) and the `opensubtitles.com` 1.1.0 npm
 * package (methods.json):
 *   GET  /subtitles?… → 200 { total_pages, total_count, per_page, page, data: [{ id, type: "subtitle", attributes: {
 *          language: "pt-BR", download_count, hearing_impaired, ai_translated, machine_translated, release,
 *          files: [{ file_id, file_name }], feature_details: { … } } }] }
 *   POST /download { "file_id": n } → 200 { link, file_name, requests, remaining, message, reset_time, reset_time_utc }
 *        quota used up → 406 { requests, remaining, message, reset_time, reset_time_utc } (the API's documented answer;
 *        any 4xx whose body says remaining ≤ 0 or carries a reset time counts as the quota too)
 *   401 / 403 → the key is invalid or not allowed ("You cannot consume this service" without one).
 * Anonymous downloads (no user login: the consumer allows them): 5 per 24 h per IP; searching is unlimited.
 */
object OpenSubtitlesLogic {
    const val API = "https://api.opensubtitles.com/api/v1"
    const val TIMEOUT_MS = 10_000
    /** Largest API answer / subtitle file read. */
    const val MAX_BYTES = 2 * 1024 * 1024
    const val MAX_RESULTS = 50
    const val MAX_LANGUAGES = 6
    /** Searched when the web app sent no usable language (owner's choice: Brazil, Portugal, English, Spanish). */
    val BASE_LANGUAGES = listOf("pt-br", "pt-pt", "en", "es")

    /** Every language code OpenSubtitles knows (GET /infos/languages; lower case). Same list as core OPEN_SUBTITLES_LANGUAGES. */
    val LANGUAGES: Set<String> = (
        "af sq ar an hy at eu be bn bs br bg my ca zh-cn zh-tw ze cs da nl en eo et fi fr ka de gl el he hi hr hu is id it ja kk km ko lv " +
            "lt lb mk ml ms ma mn me no nb oc fa pl pt-pt pt-br ro ru se sr si sk sl es sw sv sy ta te tl th tr uk ur uz vi"
        ).split(' ').toSet()

    /** The search parameters this app sends, and what their values may look like. */
    private val PARAMS: Map<String, Regex> = mapOf(
        "episode_number" to Regex("^\\d{1,4}$"),
        "imdb_id" to Regex("^\\d{1,10}$"),
        "parent_imdb_id" to Regex("^\\d{1,10}$"),
        "parent_tmdb_id" to Regex("^\\d{1,10}$"),
        "query" to Regex("^[^\\u0000-\\u001f\\u007f]{1,200}$"),
        "season_number" to Regex("^\\d{1,3}$"),
        "tmdb_id" to Regex("^\\d{1,10}$"),
        "type" to Regex("^(movie|episode)$"),
        "year" to Regex("^(19|20|21)\\d{2}$"),
    )
    /** A search needs one of these (with `type`). */
    val IDENTIFIERS = setOf("tmdb_id", "imdb_id", "parent_tmdb_id", "parent_imdb_id", "query")
    private val LANGUAGE_CODE = Regex("^[a-z]{2}(-[a-z]{2})?$")

    fun isLanguage(code: String): Boolean = code in LANGUAGES

    /** "PIPO v1.5.0": the help centre asks for the application's name and version. */
    fun userAgent(versionName: String): String = "PIPO v$versionName"

    /** Headers of an API request. The key goes in `Api-Key` only; nothing here is ever logged. */
    fun headers(apiKey: String, versionName: String, json: Boolean = false): Map<String, String> {
        val h = linkedMapOf("Api-Key" to apiKey, "User-Agent" to userAgent(versionName), "Accept" to "application/json")
        if (json) h["Content-Type"] = "application/json"
        return h
    }

    /** Form encoding (space → "+"), as core formEncode writes it. */
    fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")

    /** Only the parameters this app sends, with valid values (lower case). */
    fun cleanParams(params: Map<String, String>): Map<String, String> {
        val out = TreeMap<String, String>()
        for ((k, v) in params) {
            val value = v.trim().lowercase(Locale.ROOT)
            if (PARAMS[k]?.matches(value) == true) out[k] = value
        }
        return out
    }

    /** Known codes only, lower case, no duplicates, at most MAX_LANGUAGES, in the given order. */
    fun cleanLanguages(languages: List<String>): List<String> =
        languages.map { it.trim().lowercase(Locale.ROOT) }.filter { isLanguage(it) }.distinct().take(MAX_LANGUAGES)

    /**
     * The query string of a search: parameters in alphabetical order, lower-case values form-encoded ("+" for spaces),
     * `languages` comma-separated in alphabetical order. Same string as core subtitleQueryString.
     */
    fun queryString(params: Map<String, String>, languages: List<String>): String {
        val all = TreeMap<String, String>()
        for ((k, v) in cleanParams(params)) all[k] = encode(v)
        val langs = cleanLanguages(languages).sorted()
        if (langs.isNotEmpty()) all["languages"] = langs.joinToString(",")
        return all.entries.joinToString("&") { "${it.key}=${it.value}" }
    }

    fun searchUrl(search: SubtitleSearch): String = "$API/subtitles?" + queryString(search.params, search.languages)

    fun downloadUrl(): String = "$API/download"

    fun downloadBody(fileId: Long): String = JSONObject().put("file_id", fileId).toString()

    /** A string field, null when absent or JSON null (Android's org.json returns "null" for those from optString). */
    private fun str(o: JSONObject, key: String): String? = if (o.isNull(key)) null else o.optString(key, "").trim().ifEmpty { null }

    /** The results of a search answer (first file of each), in the API's order; malformed entries are skipped. */
    fun parseSearch(body: String): List<SubtitleResult> {
        val data = JSONObject(body).optJSONArray("data") ?: return emptyList()
        val out = ArrayList<SubtitleResult>()
        for (i in 0 until data.length()) {
            val a = data.optJSONObject(i)?.optJSONObject("attributes") ?: continue
            val file = a.optJSONArray("files")?.optJSONObject(0) ?: continue
            val fileId = file.optLong("file_id", 0L)
            val language = str(a, "language")?.lowercase(Locale.ROOT) ?: continue
            if (fileId <= 0L || !LANGUAGE_CODE.matches(language)) continue
            out += SubtitleResult(
                fileId = fileId,
                language = language,
                release = (str(a, "release") ?: "").take(300),
                downloads = a.optLong("download_count", 0L).coerceAtLeast(0L),
                hearingImpaired = a.optBoolean("hearing_impaired", false),
                machineTranslated = a.optBoolean("ai_translated", false) || a.optBoolean("machine_translated", false),
                fileName = str(file, "file_name")?.take(300),
            )
            if (out.size >= MAX_RESULTS * 2) break
        }
        return out
    }

    /**
     * Results in the order they are offered: the viewer's language order first (others last), AI / machine translations
     * after human ones of the same language, then the most downloaded, then those not made for the hearing impaired, then
     * the API's order. One entry per file, at most MAX_RESULTS. Same rules as core rankSubtitles.
     */
    fun rank(results: List<SubtitleResult>, languages: List<String>): List<SubtitleResult> {
        val order = languages.map { it.lowercase(Locale.ROOT) }
        fun langRank(r: SubtitleResult): Int = order.indexOf(r.language.lowercase(Locale.ROOT)).let { if (it < 0) order.size else it }
        return results.distinctBy { it.fileId }
            .sortedWith(
                compareBy<SubtitleResult>({ langRank(it) }, { it.machineTranslated })
                    .thenByDescending { it.downloads }
                    .thenBy { it.hearingImpaired },
            )
            .take(MAX_RESULTS)
    }

    /** "2022-04-08T13:03:16.000Z" → epoch ms (UTC); null when absent or unreadable. */
    fun parseResetUtc(value: String?): Long? {
        val v = value?.trim()?.takeIf { it.length >= 19 } ?: return null
        return runCatching {
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC"); isLenient = false }.parse(v.substring(0, 19))?.time
        }.getOrNull()
    }

    private fun jsonOrNull(body: String?): JSONObject? = body?.let { runCatching { JSONObject(it) }.getOrNull() }

    /** What a failed API answer means for the viewer. */
    fun failureOf(status: Int, body: String?): SubtitleFailure {
        val o = jsonOrNull(body)
        val reset = o?.let { parseResetUtc(str(it, "reset_time_utc")) }
        val remaining = if (o != null && o.has("remaining") && !o.isNull("remaining")) o.optInt("remaining", 1) else null
        return when {
            status == 401 || status == 403 -> SubtitleFailure(SubtitleErrorKind.INVALID_KEY)
            status == 406 -> SubtitleFailure(SubtitleErrorKind.QUOTA, reset)
            status in 400..499 && status != 429 && (remaining != null && remaining <= 0 || reset != null) -> SubtitleFailure(SubtitleErrorKind.QUOTA, reset)
            else -> SubtitleFailure(SubtitleErrorKind.SERVER)
        }
    }

    /** The answer to POST /download: the temporary link to the file, or why there is none. */
    fun parseDownload(status: Int, body: String?): DownloadAnswer {
        if (status !in 200..299) return DownloadAnswer.Failed(failureOf(status, body))
        val o = jsonOrNull(body) ?: return DownloadAnswer.Failed(SubtitleFailure(SubtitleErrorKind.SERVER))
        val link = str(o, "link")
        if (link == null || !(link.startsWith("https://", true) || link.startsWith("http://", true))) {
            val remaining = if (o.has("remaining") && !o.isNull("remaining")) o.optInt("remaining", 1) else 1
            return DownloadAnswer.Failed(
                if (remaining <= 0) SubtitleFailure(SubtitleErrorKind.QUOTA, parseResetUtc(str(o, "reset_time_utc"))) else SubtitleFailure(SubtitleErrorKind.SERVER),
            )
        }
        return DownloadAnswer.Link(link, str(o, "file_name"), if (o.has("remaining") && !o.isNull("remaining")) o.optInt("remaining") else null)
    }

    private fun startsWithBytes(b: ByteArray, vararg prefix: Int): Boolean =
        b.size >= prefix.size && prefix.indices.all { (b[it].toInt() and 0xFF) == prefix[it] }

    /**
     * The file as UTF-8 without a byte-order mark: UTF-16 (with its mark) and legacy Windows-1252 files — still common
     * for Portuguese and Spanish subtitles — are converted, so accents read right in the player.
     */
    fun toUtf8(bytes: ByteArray): ByteArray {
        if (startsWithBytes(bytes, 0xFF, 0xFE) || startsWithBytes(bytes, 0xFE, 0xFF)) return String(bytes, Charsets.UTF_16).toByteArray(Charsets.UTF_8)
        val body = if (startsWithBytes(bytes, 0xEF, 0xBB, 0xBF)) bytes.copyOfRange(3, bytes.size) else bytes
        return try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(body))
            body
        } catch (e: CharacterCodingException) {
            String(body, Charset.forName("windows-1252")).toByteArray(Charsets.UTF_8)
        }
    }

    /** "vtt" for a WebVTT file, else "srt" (what OpenSubtitles serves by default). */
    fun formatOf(utf8: ByteArray): String {
        val head = String(utf8, 0, minOf(utf8.size, 64), Charsets.UTF_8).trimStart('\uFEFF', ' ', '\t', '\r', '\n')
        return if (head.startsWith("WEBVTT")) "vtt" else "srt"
    }

    private val SRT_TIMING = Regex("\\d{1,2}:\\d{2}:\\d{2}[,.]\\d{1,3}\\s*-->\\s*\\d{1,2}:\\d{2}:\\d{2}[,.]\\d{1,3}")

    /** A file the player can read: WebVTT with its header, or SubRip with at least one timing line (never an HTML page). */
    fun looksLikeSubtitle(utf8: ByteArray, format: String): Boolean {
        val text = String(utf8, Charsets.UTF_8)
        return if (format == "vtt") text.trimStart('\uFEFF', ' ', '\t', '\r', '\n').startsWith("WEBVTT") && text.contains("-->") else SRT_TIMING.containsMatchIn(text)
    }

    fun mimeOf(format: String): String = if (format == "vtt") "text/vtt" else "application/x-subrip"

    /** OpenSubtitles code → BCP 47 for the track ("pt-br" → "pt-BR"). */
    fun bcp47(code: String): String {
        val p = code.lowercase(Locale.ROOT).split('-')
        return if (p.size == 2) "${p[0]}-${p[1].uppercase(Locale.ROOT)}" else p[0]
    }

    /** The side-loaded track of a downloaded subtitle (MediaItem.SubtitleConfiguration in PlayerActivity). */
    fun trackSpec(fileId: Long, format: String, language: String, languageName: String): SubtitleTrackSpec =
        SubtitleTrackSpec(id = "opensubtitles:$fileId", mimeType = mimeOf(format), language = bcp47(language), label = "$languageName · OpenSubtitles.com")

    /** True for the player track of [spec]: Media3 prefixes merged formats' ids ("1:opensubtitles:42"), so the label also counts. */
    fun matchesTrack(formatId: String?, formatLabel: String?, spec: SubtitleTrackSpec): Boolean =
        formatId == spec.id || formatId?.endsWith(":" + spec.id) == true || (formatLabel != null && formatLabel == spec.label)

    // ---------- answers to the page (window.__nexusSubtitles) ----------

    fun searchAnswer(id: String, results: List<SubtitleResult>): JSONObject =
        JSONObject().put("id", id).put("ok", true).put("results", JSONArray().apply { results.forEach { put(it.toJson()) } })

    fun fileAnswer(id: String, fileId: Long, text: String, format: String): JSONObject =
        JSONObject().put("id", id).put("ok", true).put("file", JSONObject().put("fileId", fileId).put("text", text).put("format", format))

    fun failureAnswer(id: String, failure: SubtitleFailure): JSONObject =
        JSONObject().put("id", id).put("ok", false).put("error", failure.kind.wire).apply { failure.resetAtMs?.let { put("resetAt", it) } }
}

/** What to search for one film / episode, as the web app sent it (core subtitleSearchParams / subtitleLanguages). */
data class SubtitleSearch(
    /** Validated parameters without `languages`. */
    val params: Map<String, String>,
    /** OpenSubtitles codes in the viewer's order of preference. */
    val languages: List<String>,
    /** The subtitle this profile chose for the item before (applied at start when its file is still cached). */
    val chosen: ChosenSubtitle? = null,
) {
    companion object {
        /** Null when nothing usable was sent (no title or id to search with). */
        fun parse(o: JSONObject?): SubtitleSearch? {
            if (o == null) return null
            val raw = o.optJSONObject("params") ?: return null
            val map = HashMap<String, String>()
            for (k in raw.keys()) if (!raw.isNull(k)) map[k] = raw.optString(k, "")
            val params = OpenSubtitlesLogic.cleanParams(map)
            if (params.keys.none { it in OpenSubtitlesLogic.IDENTIFIERS } || "type" !in params) return null
            val arr = o.optJSONArray("languages")
            val langs = OpenSubtitlesLogic.cleanLanguages(if (arr == null) emptyList() else (0 until arr.length()).map { arr.optString(it, "") })
            return SubtitleSearch(params, langs.ifEmpty { OpenSubtitlesLogic.BASE_LANGUAGES }, ChosenSubtitle.parse(o.optJSONObject("chosen")))
        }
    }
}

/** A subtitle chosen for an item: its file, language, release and format. */
data class ChosenSubtitle(val fileId: Long, val language: String, val release: String?, val format: String) {
    companion object {
        fun parse(o: JSONObject?): ChosenSubtitle? {
            if (o == null) return null
            val fileId = o.optLong("fileId", 0L)
            val language = if (o.isNull("language")) "" else o.optString("language", "").lowercase(Locale.ROOT)
            val format = if (o.isNull("format")) "" else o.optString("format", "")
            if (fileId <= 0L || !OpenSubtitlesLogic.isLanguage(language) || (format != "srt" && format != "vtt")) return null
            val release = if (o.isNull("release")) null else o.optString("release", "").trim().take(200).ifEmpty { null }
            return ChosenSubtitle(fileId, language, release, format)
        }
    }
}

/** One subtitle found: the first file of an OpenSubtitles result. */
data class SubtitleResult(
    val fileId: Long,
    /** Lower case ("pt-br"). */
    val language: String,
    val release: String,
    val downloads: Long,
    val hearingImpaired: Boolean,
    /** `ai_translated` or `machine_translated`. */
    val machineTranslated: Boolean,
    val fileName: String? = null,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("fileId", fileId).put("language", language).put("release", release).put("downloads", downloads)
        .put("hearingImpaired", hearingImpaired).put("machineTranslated", machineTranslated)
        .apply { fileName?.let { put("fileName", it) } }
}

/** Why there are no subtitles to show; [wire] is the page's error name (native/subtitles.ts). */
enum class SubtitleErrorKind(val wire: String) {
    NO_RESULTS("no-results"),
    /** The daily download limit (5 per 24 h per IP without an account). */
    QUOTA("quota"),
    NETWORK("network"),
    INVALID_KEY("invalid-key"),
    SERVER("server"),
    /** The file is not a subtitle the player can read. */
    BAD_FILE("bad-file"),
}

/** [resetAtMs]: when the daily quota resets, when the API said so. */
data class SubtitleFailure(val kind: SubtitleErrorKind, val resetAtMs: Long? = null)

sealed class DownloadAnswer {
    data class Link(val url: String, val fileName: String?, val remaining: Int?) : DownloadAnswer()
    data class Failed(val failure: SubtitleFailure) : DownloadAnswer()
}

/** The side-loaded subtitle track: id, MIME type ("application/x-subrip" / "text/vtt"), BCP 47 language and label. */
data class SubtitleTrackSpec(val id: String, val mimeType: String, val language: String, val label: String)
