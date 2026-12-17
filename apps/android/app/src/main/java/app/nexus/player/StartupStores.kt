package app.nexus.player

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.TransferListener

/**
 * One HTTP DataSource.Factory per (User-Agent, headers), shared by the full player and the Live TV preview, so
 * zapping does not rebuild it. DefaultHttpDataSource sits on HttpURLConnection, whose keep-alive pool is
 * process-wide: reusing the same factory/settings lets HLS playlist and segment requests to the same host reuse
 * sockets. [onOpened] reports the URL a request actually landed on after redirects (used by [StreamInfoStore]).
 */
@OptIn(UnstableApi::class)
object NexusHttp {
    const val CONNECT_TIMEOUT_MS = 8_000
    const val READ_TIMEOUT_MS = 15_000

    /** Called on a loader thread with (requested URI, final URI after redirects) for each opened transfer. */
    @Volatile var onOpened: ((Uri, Uri) -> Unit)? = null

    private var cached: Pair<String, DefaultHttpDataSource.Factory>? = null

    private val transfers = object : TransferListener {
        override fun onTransferInitializing(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) = Unit
        override fun onTransferStart(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {
            val final = source.uri ?: return
            onOpened?.invoke(dataSpec.uri, final)
        }
        override fun onBytesTransferred(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean, bytesTransferred: Int) = Unit
        override fun onTransferEnd(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) = Unit
    }

    @Synchronized
    fun factory(userAgent: String, headers: Map<String, String>): DefaultHttpDataSource.Factory {
        val key = userAgent + "\u0000" + headers.entries.joinToString("\u0000") { "${it.key}=${it.value}" }
        cached?.let { (k, f) -> if (k == key) return f }
        val f = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true) // many providers redirect https → http
            .setConnectTimeoutMs(CONNECT_TIMEOUT_MS)
            .setReadTimeoutMs(READ_TIMEOUT_MS)
            .setUserAgent(userAgent)
            .setDefaultRequestProperties(headers)
            .setTransferListener(transfers)
        cached = key to f
        return f
    }
}

/** Persisted LRU of [StreamInfo] (500 entries, 1 day). Main thread only. */
object StreamInfoStore {
    const val CAPACITY = 500
    const val TTL_MS = 24L * 60 * 60 * 1000
    private const val PREFS = "nexus-startup"
    private const val KEY = "streamInfo"
    private var lru: ExpiringLru? = null

    private fun lru(context: Context): ExpiringLru = lru ?: ExpiringLru.parse(
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null), CAPACITY, TTL_MS, System.currentTimeMillis(),
    ).also { lru = it }

    fun get(context: Context, key: String): StreamInfo? = StreamInfo.parse(lru(context).get(key, System.currentTimeMillis()))

    fun put(context: Context, key: String, info: StreamInfo) {
        val now = System.currentTimeMillis()
        lru(context).put(key, info.toJson(), now)
        save(context, now)
    }

    fun invalidate(context: Context, key: String) {
        if (lru(context).remove(key)) save(context, System.currentTimeMillis())
    }

    private fun save(context: Context, now: Long) {
        val l = lru ?: return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, l.serialize(now)).apply()
    }
}
