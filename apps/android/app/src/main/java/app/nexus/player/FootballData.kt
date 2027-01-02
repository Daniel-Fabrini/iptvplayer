package app.nexus.player

import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Official football data (football-data.org) in this build. The API key comes only from the CI secret
 * FOOTBALL_DATA_API_KEY, through Gradle, into BuildConfig.FOOTBALL_DATA_API_KEY (app/build.gradle.kts); it is empty in
 * local builds and forks, and then the feature is hidden everywhere: no bridge capability, no request, nothing in the
 * Sports hub. The key never leaves the native side: the page only sees `footballDataAvailable()` and the answers
 * (FootballDataLogic), it is not logged, not in a crash report and not in backups (backups are off).
 */
object FootballData {
    val available: Boolean get() = BuildConfig.FOOTBALL_DATA_API_KEY.isNotBlank()

    @Volatile private var client: FootballDataClient? = null

    /** One background thread: requests go one at a time (the page queues them too). */
    private val worker: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "nexus-football").apply { isDaemon = true } }

    fun client(): FootballDataClient = client ?: synchronized(this) {
        client ?: FootballDataClient(BuildConfig.FOOTBALL_DATA_API_KEY).also { client = it }
    }

    /** Runs [task] off the main thread. */
    fun background(task: () -> Unit) { worker.execute { task() } }
}
