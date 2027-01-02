package app.nexus.player

import org.json.JSONObject
import java.net.URI

/**
 * Which channels show a football game (Sports hub): two public TV listings the owner chose — the pure decisions,
 * JVM-tested (ListingsTest). The page asks for a source by its id, never a URL; the shell fetches exactly one page per
 * source (the allow-list below), over https, without cookies or anything about the viewer (an honest User-Agent with the
 * app's name and version only), and trims it before it crosses the bridge:
 *   trivela — from `<div class="tvs-ct">` (the day's header) to the end of the games' `<table class="tvs-tbl">`;
 *   ondeda  — the page's schema.org JSON-LD scripts only.
 * Everything is parsed in the page (core listings.ts); a page whose format changed gives `format` and nothing is shown.
 * Redirects are followed only to the same host (at most MAX_REDIRECTS); answers are read up to MAX_BYTES (gzip allowed).
 *
 * Answers reach the page as {id, source, ok, body | error, status?} through window.__nexusListings.
 */
object ListingsLogic {
    const val TIMEOUT_MS = 10_000
    /** Largest page read (decompressed): the listings are ~250 KB and ~110 KB. */
    const val MAX_BYTES = 1_536 * 1024
    /** Largest trimmed answer handed to the page (the table is ~15 KB, the JSON-LD ~35 KB). */
    const val MAX_ANSWER_CHARS = 400 * 1024
    const val MAX_REDIRECTS = 2
    const val MAX_REQUEST_CHARS = 256
    /** The shell's own limit, whatever the page asks: one request per source at most every 10 minutes. */
    const val MIN_GAP_MS = 10 * 60_000L

    /** The allow-list: a source id and its one page. */
    val SOURCES: Map<String, String> = linkedMapOf(
        "trivela" to "https://trivela.com.br/onde-assistir/futebol-ao-vivo-os-jogos-de-hoje-na-tv/",
        "ondeda" to "https://ondeda.com/",
    )

    private val ID = Regex("^[A-Za-z0-9_-]{1,40}$")
    private val TRIVELA_START = Regex("<div\\b[^>]*\\bclass\\s*=\\s*\"(?:[^\"]*\\s)?tvs-ct(?:\\s[^\"]*)?\"", RegexOption.IGNORE_CASE)
    private val TABLE_END = Regex("</table\\s*>", RegexOption.IGNORE_CASE)
    private val LD_JSON = Regex(
        "<script\\b[^>]*\\btype\\s*=\\s*[\"']application/ld\\+json[\"'][^>]*>([\\s\\S]*?)</script\\s*>",
        RegexOption.IGNORE_CASE,
    )

    fun urlOf(source: String?): String? = if (source == null) null else SOURCES[source]

    /** Only the allow-listed pages themselves (exactly), https. */
    fun isAllowedUrl(url: String?): Boolean = url != null && SOURCES.containsValue(url) && url.startsWith("https://")

    private fun hostOf(u: URI): String? = u.host?.lowercase()

    /**
     * Where a redirect may go: an https address on the SAME host as the page asked for (no user info, default port, no
     * fragment), resolved against the current address. Null for anything else (the request then fails: `redirect`).
     */
    fun redirectTarget(current: String, location: String?): String? {
        if (location.isNullOrBlank() || location.length > 2048) return null
        val base = runCatching { URI(current) }.getOrNull() ?: return null
        val next = runCatching { base.resolve(location.trim()) }.getOrNull() ?: return null
        if (next.scheme?.lowercase() != "https" || next.rawUserInfo != null || next.rawFragment != null) return null
        if (next.port != -1 && next.port != 443) return null
        val host = hostOf(next) ?: return null
        if (host != hostOf(base)) return null
        return next.toString()
    }

    /** Headers of a request: nothing about the viewer — the app's name and version, what it accepts. */
    fun headers(version: String): Map<String, String> = linkedMapOf(
        "User-Agent" to "PIPO/${version.filter { it.isLetterOrDigit() || it == '.' || it == '-' }.take(24)} (Android; TV listings)",
        "Accept" to "text/html,application/xhtml+xml",
        "Accept-Encoding" to "gzip",
    )

    /** The page's request JSON {id, source} → its id and source; null when anything is off. */
    fun parseRequest(json: String?): Pair<String, String>? {
        if (json == null || json.length > MAX_REQUEST_CHARS) return null
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val id = (if (o.has("id") && !o.isNull("id")) o.opt("id") as? String else null)?.takeIf { ID.matches(it) } ?: return null
        val source = (if (o.has("source") && !o.isNull("source")) o.opt("source") as? String else null)?.takeIf { SOURCES.containsKey(it) } ?: return null
        return id to source
    }

    /** What the page needs of a listing: the Trivela day header and table, or Onde Dá?'s JSON-LD. Null: not found. */
    fun trim(source: String, html: String): String? = when (source) {
        "trivela" -> trimTrivela(html)
        "ondeda" -> trimOndeDa(html)
        else -> null
    }?.takeIf { it.isNotBlank() && it.length <= MAX_ANSWER_CHARS }

    fun trimTrivela(html: String): String? {
        val start = TRIVELA_START.find(html) ?: return null
        val end = TABLE_END.find(html, start.range.first) ?: return null
        return html.substring(start.range.first, end.range.last + 1)
    }

    fun trimOndeDa(html: String): String? {
        val scripts = LD_JSON.findAll(html).map { it.groupValues[1].trim() }.filter { it.isNotEmpty() }.toList()
        if (scripts.isEmpty()) return null
        return scripts.joinToString("\n") { "<script type=\"application/ld+json\">$it</script>" }
    }

    fun failure(id: String, source: String, error: String, status: Int? = null): JSONObject = JSONObject().apply {
        put("id", id); put("source", source); put("ok", false); put("error", error)
        status?.let { put("status", it) }
    }

    fun answer(id: String, source: String, body: String): JSONObject = JSONObject().apply {
        put("id", id); put("source", source); put("ok", true); put("body", body)
    }
}

/** The shell's own per-source limit (ListingsLogic.MIN_GAP_MS between two requests of one source). Thread-safe. */
class ListingsGate(private val gapMs: Long = ListingsLogic.MIN_GAP_MS, private val clock: () -> Long = System::currentTimeMillis) {
    private val last = HashMap<String, Long>()

    /** True when a request of `source` may go now (it is counted). */
    @Synchronized
    fun tryAcquire(source: String): Boolean {
        val now = clock()
        val prev = last[source]
        if (prev != null && now - prev < gapMs) return false
        last[source] = now
        return true
    }
}
