package app.nexus.player

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Tiny channel-logo loader for the player's top bar (no image library): one background thread,
 * size-capped download, down-sampled decode, small memory cache. Failures just leave the logo hidden.
 * URLs are never logged.
 */
object LogoLoader {
    private const val MAX_BYTES = 1_000_000
    private const val TARGET_PX = 160
    private val executor = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val cache = LruCache<String, Bitmap>(24)

    /** Calls [onLoaded] on the main thread with the bitmap, or null when it could not be loaded. */
    fun load(url: String, onLoaded: (Bitmap?) -> Unit) {
        if (!PlayRequest.isAllowedUrl(url)) { onLoaded(null); return }
        cache.get(url)?.let { onLoaded(it); return }
        executor.execute {
            val bitmap = runCatching { fetch(url) }.getOrNull()
            if (bitmap != null) cache.put(url, bitmap)
            main.post { onLoaded(bitmap) }
        }
    }

    private fun fetch(url: String): Bitmap? {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 8_000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "NEXUS/${BuildConfig.VERSION_NAME} (Android)")
        }
        try {
            if (conn.responseCode !in 200..299) return null
            val out = ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    if (out.size() > MAX_BYTES) return null
                }
            }
            val bytes = out.toByteArray()
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= TARGET_PX && bounds.outHeight / (sample * 2) >= TARGET_PX) sample *= 2
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        } finally {
            conn.disconnect()
        }
    }
}
