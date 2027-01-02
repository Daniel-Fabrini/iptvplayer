package app.nexus.player

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** One HTTP exchange with OpenSubtitles (an interface so the requests are unit-tested without a network). */
data class OsRequest(val method: String, val url: String, val headers: Map<String, String>, val body: String? = null)

class OsResponse(val status: Int, val body: ByteArray) {
    fun text(): String = String(body, Charsets.UTF_8)
}

fun interface OsTransport {
    /** Throws IOException when the server could not be reached (DNS, refused, timeout…). */
    @Throws(IOException::class)
    fun send(request: OsRequest): OsResponse
}

/**
 * HttpURLConnection: ~10 s timeouts, redirects followed (the help centre asks for it; the API redirects a search to its
 * canonical query), answers read up to OpenSubtitlesLogic.MAX_BYTES. Blocking: never on the main thread.
 */
object UrlConnectionTransport : OsTransport {
    override fun send(request: OsRequest): OsResponse {
        val conn = URL(request.url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = request.method
            conn.connectTimeout = OpenSubtitlesLogic.TIMEOUT_MS
            conn.readTimeout = OpenSubtitlesLogic.TIMEOUT_MS
            conn.instanceFollowRedirects = true
            conn.useCaches = false
            for ((k, v) in request.headers) conn.setRequestProperty(k, v)
            val body = request.body
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val stream: InputStream? = if (status in 200..299) conn.inputStream else conn.errorStream
            return OsResponse(status, stream?.use { readCapped(it) } ?: ByteArray(0))
        } finally {
            conn.disconnect()
        }
    }

    private fun readCapped(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) return out.toByteArray()
            out.write(buf, 0, n)
            if (out.size() > OpenSubtitlesLogic.MAX_BYTES) throw IOException("Answer too large")
        }
    }
}

/** Where a downloaded subtitle is kept. */
enum class SubtitleKeep {
    /** The cache by file id: re-watching or resuming never spends the daily quota again. */
    CACHE,
    /** Incognito in the player: a session folder, emptied when the player closes (and when the next one opens). */
    SESSION,
    /** Incognito in the web player: not written at all (the text goes to the page). */
    NONE,
}

/**
 * Downloaded subtitles by OpenSubtitles file id (cacheDir/nx-subs/<fileId>.srt|vtt), at most MAX_FILES / MAX_BYTES (the
 * least recently used go first), plus the incognito session folder. Plain files: no index, nothing about what was
 * watched beyond the file id. Thread-safe.
 */
class SubtitleCache(private val dir: File, private val sessionDir: File) {
    /** The file for [fileId] when it is cached (the session folder first), touched as recently used; else null. */
    @Synchronized
    fun cached(fileId: Long): File? {
        for (d in listOf(sessionDir, dir)) for (ext in FORMATS) {
            val f = File(d, "$fileId.$ext")
            if (f.isFile && f.length() > 0) { if (d === dir) f.setLastModified(System.currentTimeMillis()); return f }
        }
        return null
    }

    /** Stores the (UTF-8) file; returns it, or null for [SubtitleKeep.NONE]. Written to a temporary name, then renamed. */
    @Synchronized
    @Throws(IOException::class)
    fun put(fileId: Long, format: String, utf8: ByteArray, keep: SubtitleKeep): File? {
        val target = when (keep) {
            SubtitleKeep.CACHE -> dir
            SubtitleKeep.SESSION -> sessionDir
            SubtitleKeep.NONE -> return null
        }
        if (!target.isDirectory && !target.mkdirs()) throw IOException("No cache folder")
        val ext = if (format == "vtt") "vtt" else "srt"
        FORMATS.filter { it != ext }.forEach { File(target, "$fileId.$it").delete() }
        val file = File(target, "$fileId.$ext")
        val tmp = File(target, "$fileId.$ext.tmp")
        tmp.writeBytes(utf8)
        if (!tmp.renameTo(file)) { tmp.delete(); throw IOException("Could not store the subtitle") }
        if (keep == SubtitleKeep.CACHE) trim()
        return file
    }

    /** Empties the incognito session folder. */
    @Synchronized
    fun clearSession() { sessionDir.deleteRecursively() }

    private fun trim() {
        val files = dir.listFiles { f -> f.isFile && FORMATS.any { f.name.endsWith(".$it") } } ?: return
        val byAge = files.sortedByDescending { it.lastModified() }
        var total = 0L
        byAge.forEachIndexed { i, f ->
            total += f.length()
            if (i >= MAX_FILES || total > MAX_BYTES) f.delete()
        }
    }

    companion object {
        val FORMATS = listOf("srt", "vtt")
        const val MAX_FILES = 200
        const val MAX_BYTES = 20L * 1024 * 1024

        /** "srt" / "vtt" from a cached file's name. */
        fun formatOf(file: File): String = if (file.name.endsWith(".vtt")) "vtt" else "srt"
    }
}

sealed class SearchOutcome {
    /** In the API's order (the caller ranks them for the viewer). */
    data class Found(val results: List<SubtitleResult>) : SearchOutcome()
    data class Failed(val failure: SubtitleFailure) : SearchOutcome()
}

sealed class DownloadOutcome {
    /** [file] is null only for SubtitleKeep.NONE; [text] reads it (UTF-8). */
    class Saved(val format: String, val file: File?, private val content: ByteArray?) : DownloadOutcome() {
        fun text(): String = String(content ?: file?.readBytes() ?: ByteArray(0), Charsets.UTF_8)
    }
    data class Failed(val failure: SubtitleFailure) : DownloadOutcome()
}

/**
 * OpenSubtitles.com client (blocking: call from a background thread). No user login: anonymous downloads, 5 per 24 h
 * per IP. The key is only ever put in the `Api-Key` header of API requests (never on the download link's host, never
 * logged, never handed to the page). Errors become [SubtitleFailure]s the player explains.
 */
class OpenSubtitlesClient(
    private val apiKey: String,
    private val versionName: String,
    val cache: SubtitleCache,
    private val transport: OsTransport = UrlConnectionTransport,
) {
    val available: Boolean get() = apiKey.isNotBlank()

    fun search(search: SubtitleSearch): SearchOutcome {
        if (!available) return SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.INVALID_KEY))
        val response = try {
            transport.send(OsRequest("GET", OpenSubtitlesLogic.searchUrl(search), OpenSubtitlesLogic.headers(apiKey, versionName)))
        } catch (e: IOException) {
            return SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.NETWORK))
        }
        if (response.status !in 200..299) return SearchOutcome.Failed(OpenSubtitlesLogic.failureOf(response.status, response.text()))
        val results = try { OpenSubtitlesLogic.parseSearch(response.text()) } catch (e: Exception) { return SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.SERVER)) }
        return if (results.isEmpty()) SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.NO_RESULTS)) else SearchOutcome.Found(results)
    }

    /**
     * The subtitle file [fileId]: the cached copy when there is one (no quota spent), else POST /download for the
     * temporary link and the file from it, converted to UTF-8, checked to be a subtitle and kept as [keep] says.
     */
    fun download(fileId: Long, keep: SubtitleKeep): DownloadOutcome {
        cache.cached(fileId)?.let { return DownloadOutcome.Saved(SubtitleCache.formatOf(it), it, null) }
        if (!available) return DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.INVALID_KEY))
        val answer = try {
            transport.send(OsRequest("POST", OpenSubtitlesLogic.downloadUrl(), OpenSubtitlesLogic.headers(apiKey, versionName, json = true), OpenSubtitlesLogic.downloadBody(fileId)))
        } catch (e: IOException) {
            return DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.NETWORK))
        }
        val link = when (val d = OpenSubtitlesLogic.parseDownload(answer.status, answer.text())) {
            is DownloadAnswer.Link -> d
            is DownloadAnswer.Failed -> return DownloadOutcome.Failed(d.failure)
        }
        val file = try {
            transport.send(OsRequest("GET", link.url, mapOf("User-Agent" to OpenSubtitlesLogic.userAgent(versionName))))
        } catch (e: IOException) {
            return DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.NETWORK))
        }
        if (file.status !in 200..299 || file.body.isEmpty()) return DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.SERVER))
        val utf8 = OpenSubtitlesLogic.toUtf8(file.body)
        val format = OpenSubtitlesLogic.formatOf(utf8)
        if (!OpenSubtitlesLogic.looksLikeSubtitle(utf8, format)) return DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.BAD_FILE))
        val saved = try { cache.put(fileId, format, utf8, keep) } catch (e: IOException) { return DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.SERVER)) }
        return DownloadOutcome.Saved(format, saved, if (saved == null) utf8 else null)
    }
}
