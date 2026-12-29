package app.nexus.player

import android.content.Context
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Online subtitles from OpenSubtitles.com in this build. The API key comes only from the CI secret
 * OPENSUBTITLES_API_KEY, through Gradle, into BuildConfig.OPENSUBTITLES_API_KEY (app/build.gradle.kts); it is empty in
 * local builds and forks, and then the feature is hidden everywhere: no CC entry, no bridge capability, no request.
 * The key never leaves the native side: it is not handed to the WebView (the page only sees `subtitlesAvailable()`, the
 * results and the subtitle text), not logged, not in a crash report and not in backups (backups are off).
 */
object OpenSubtitles {
    val available: Boolean get() = BuildConfig.OPENSUBTITLES_API_KEY.isNotBlank()

    @Volatile private var client: OpenSubtitlesClient? = null

    /** One background thread: a search or a download at a time is all the player and the page ever need. */
    private val worker: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "nexus-subtitles").apply { isDaemon = true } }

    fun client(context: Context): OpenSubtitlesClient = client ?: synchronized(this) {
        client ?: OpenSubtitlesClient(
            BuildConfig.OPENSUBTITLES_API_KEY, BuildConfig.VERSION_NAME,
            SubtitleCache(File(context.cacheDir, "nx-subs"), File(context.cacheDir, "nx-subs-session")),
        ).also { client = it }
    }

    /** Runs [task] off the main thread. */
    fun background(task: () -> Unit) { worker.execute { task() } }
}
