package app.nexus.player

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import java.net.InetAddress
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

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

/**
 * The media source factory of the full player and of the Live TV preview: built the same way, so a preview player
 * handed over to the full player (PreviewHandoff) behaves exactly like one the full player would have built.
 */
@OptIn(UnstableApi::class)
object NexusMedia {
    /**
     * Live: in MPEG-TS, H.264 I-frames that are not IDR count as keyframes, so a restreamed broadcast (open GOP, an IDR
     * only every few seconds) shows its first picture at the first I-frame instead of waiting for the next IDR. VOD keeps
     * Media3's defaults (exact seeking), exactly as before.
     */
    fun sourceFactory(http: DataSource.Factory, live: Boolean): DefaultMediaSourceFactory {
        if (!live) return DefaultMediaSourceFactory(http)
        val extractors = DefaultExtractorsFactory().setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES)
        return DefaultMediaSourceFactory(DataSource.Factory { LiveTsDataSource(http.createDataSource()) }, extractors)
    }
}

/**
 * Live only: an Xtream live TS response (".../live/.../<id>.ts") is read as an endless stream whatever length the server
 * announces, so TsExtractor never seeks to the "end" of a live channel to read a duration before the first frame (it only
 * does that when a length is known). Everything else passes through unchanged.
 */
@OptIn(UnstableApi::class)
private class LiveTsDataSource(private val upstream: DataSource) : DataSource {
    override fun addTransferListener(transferListener: TransferListener) = upstream.addTransferListener(transferListener)
    override fun open(dataSpec: DataSpec): Long {
        val length = upstream.open(dataSpec)
        return if (LiveStreamFormat.isLiveTsAddress(dataSpec.uri.toString())) C.LENGTH_UNSET.toLong() else length
    }
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = upstream.read(buffer, offset, length)
    override fun getUri(): Uri? = upstream.uri
    override fun getResponseHeaders(): Map<String, List<String>> = upstream.responseHeaders
    override fun close() = upstream.close()
}

/** Servers that refuse TS (TsHostMemory), persisted. Main thread only. */
object TsHostStore {
    private const val PREFS = "nexus-startup"
    private const val KEY = "tsHosts"
    private var memory: TsHostMemory? = null

    private fun memory(context: Context): TsHostMemory = memory ?: TsHostMemory.parse(
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null),
    ).also { memory = it }

    /** True when the server of [url] is known to refuse TS: open its HLS address directly. */
    fun refusesTs(context: Context, url: String): Boolean = memory(context).refusesTs(LiveStreamFormat.serverOf(url), System.currentTimeMillis())

    fun record(context: Context, outcome: TsOutcome) {
        val m = memory(context)
        m.record(outcome, System.currentTimeMillis())
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, m.serialize()).apply()
    }
}

/**
 * DNS pre-resolution (DnsPrewarm) of a channel's or a film's servers when it is about to be played: its address's host and
 * the host of the final address remembered for it (StreamInfoStore, after redirects). Name lookups only, off the main
 * thread; never a connection to a stream address.
 */
object StreamPrewarm {
    private val dns = DnsPrewarm()
    private val worker: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "nexus-dns").apply { isDaemon = true } }

    /** UI thread (StreamInfoStore). */
    fun prewarm(context: Context, key: String?, url: String) {
        val remembered = key?.let { StreamInfoStore.get(context, StreamInfo.keyOf(it, url))?.finalUrl }
        val hosts = dns.hostsToResolve(listOf(url, remembered), System.currentTimeMillis())
        if (hosts.isEmpty()) return
        worker.execute { for (h in hosts) runCatching { InetAddress.getAllByName(h) } }
    }
}
