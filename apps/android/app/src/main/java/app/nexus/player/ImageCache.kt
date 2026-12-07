package app.nexus.player

import java.io.File
import java.security.MessageDigest

/**
 * Pure decisions for the native image path (JVM-testable): cache key, freshness, LRU trimming and the
 * Content-Type served for cached bytes.
 */
object ImageCacheLogic {
    const val MAX_BYTES = 2L * 1024 * 1024
    const val DISK_BUDGET = 40L * 1024 * 1024
    const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000

    fun key(url: String): String =
        MessageDigest.getInstance("SHA-1").digest(url.toByteArray()).joinToString("") { "%02x".format(it) }

    fun isFresh(modifiedMs: Long, nowMs: Long): Boolean = nowMs - modifiedMs in 0..MAX_AGE_MS

    data class Entry(val name: String, val size: Long, val lastUsedMs: Long)

    /** Entries to delete (oldest first) so the rest fit in `budget`. */
    fun toEvict(entries: List<Entry>, budget: Long = DISK_BUDGET): List<Entry> {
        var total = entries.sumOf { it.size }
        val out = ArrayList<Entry>()
        for (e in entries.sortedBy { it.lastUsedMs }) {
            if (total <= budget) break
            out += e; total -= e.size
        }
        return out
    }

    /** True when the request is for an image (`img=1`, or an Accept header starting with "image/"). */
    fun isImageRequest(imgParam: String?, accept: String?): Boolean =
        imgParam == "1" || (accept != null && accept.startsWith("image/"))

    /** Content-Type from the server, else sniffed from the bytes. Null when it is not an image. */
    fun imageType(header: String?, bytes: ByteArray): String? {
        val h = header?.substringBefore(';')?.trim()?.lowercase()
        if (h != null && h.startsWith("image/")) return h
        return sniff(bytes)
    }

    fun sniff(b: ByteArray): String? {
        fun at(i: Int) = if (i < b.size) b[i].toInt() and 0xFF else -1
        return when {
            at(0) == 0x89 && at(1) == 0x50 && at(2) == 0x4E && at(3) == 0x47 -> "image/png"
            at(0) == 0xFF && at(1) == 0xD8 -> "image/jpeg"
            at(0) == 0x47 && at(1) == 0x49 && at(2) == 0x46 -> "image/gif"
            at(0) == 0x52 && at(1) == 0x49 && at(8) == 0x57 && at(9) == 0x45 -> "image/webp"
            b.size > 4 && String(b, 0, minOf(b.size, 256)).trimStart().let { it.startsWith("<svg") || (it.startsWith("<?xml") && it.contains("<svg")) } -> "image/svg+xml"
            else -> null
        }
    }
}

/** Disk (cacheDir/nx-img) + small memory LRU. Files hold the bytes; a sidecar `.t` holds the type. */
class ImageCache(private val dir: File) {
    private val memory = object : LinkedHashMap<String, Pair<String, ByteArray>>(64, 0.75f, true) {
        var bytes = 0L
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<String, ByteArray>>): Boolean {
            if (bytes <= MEMORY_BUDGET) return false
            bytes -= eldest.value.second.size
            return true
        }
    }
    private var writesSinceTrim = 0

    @Synchronized
    fun get(url: String): Pair<String, ByteArray>? {
        val k = ImageCacheLogic.key(url)
        memory[k]?.let { return it }
        val f = File(dir, k)
        val t = File(dir, "$k.t")
        if (!f.isFile || !t.isFile) return null
        if (!ImageCacheLogic.isFresh(t.lastModified(), System.currentTimeMillis())) { f.delete(); t.delete(); return null }
        return runCatching {
            val v = t.readText() to f.readBytes()
            f.setLastModified(System.currentTimeMillis())
            putMemory(k, v); v
        }.getOrNull()
    }

    @Synchronized
    fun put(url: String, type: String, bytes: ByteArray) {
        val k = ImageCacheLogic.key(url)
        putMemory(k, type to bytes)
        runCatching {
            dir.mkdirs()
            File(dir, k).writeBytes(bytes)
            File(dir, "$k.t").writeText(type)
            if (++writesSinceTrim >= 20) { writesSinceTrim = 0; trim() }
        }
    }

    private fun putMemory(k: String, v: Pair<String, ByteArray>) {
        memory.remove(k)?.let { memory.bytes -= it.second.size }
        memory[k] = v; memory.bytes += v.second.size
    }

    private fun trim() {
        val files = dir.listFiles { f -> !f.name.endsWith(".t") } ?: return
        val entries = files.map { ImageCacheLogic.Entry(it.name, it.length(), it.lastModified()) }
        for (e in ImageCacheLogic.toEvict(entries)) { File(dir, e.name).delete(); File(dir, "${e.name}.t").delete() }
    }

    companion object { const val MEMORY_BUDGET = 6L * 1024 * 1024 }
}
