package app.nexus.player

import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The TV listings of the Sports hub (Trivela, Onde Dá?; see ListingsLogic): one client for the app and one background
 * thread, so the two pages are fetched one at a time. No key is involved; the viewer can turn the feature off in the
 * app's settings, and the page then asks nothing.
 */
object Listings {
    @Volatile private var client: ListingsClient? = null

    private val worker: ExecutorService = Executors.newSingleThreadExecutor { r -> Thread(r, "nexus-listings").apply { isDaemon = true } }

    fun client(): ListingsClient = client ?: synchronized(this) {
        client ?: ListingsClient(BuildConfig.VERSION_NAME).also { client = it }
    }

    /** Runs [task] off the main thread. */
    fun background(task: () -> Unit) { worker.execute { task() } }
}
