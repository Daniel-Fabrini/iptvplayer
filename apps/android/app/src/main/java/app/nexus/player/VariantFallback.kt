package app.nexus.player

/**
 * Owner's rule for channel versions: a version of a live channel that has not started (first frame, or playing) within
 * [AUTO_SWITCH_MS] gives way to the next version of the same channel, in the order the web app sent
 * ([PlayItem.fallbackOrder]: the default first — FHD², FHD, HD², HD, SD…), starting from the one that failed. Each version is
 * tried once per opening of the channel; when every version was tried nothing more happens (the usual reconnect and
 * error states stay). A zap or a choice in "Quality" starts a new opening. VOD, catch-up and channels with a single
 * version are never concerned.
 *
 * Pure decisions only: PlayerActivity owns the timer and performs the switch through switchTo, the path every channel
 * change uses.
 */
class VariantFallback {
    /** What to do with the timer when a version starts loading. */
    enum class Start { ARM, KEEP, OFF }

    /** What a version that started playing means. */
    enum class Settle {
        /** Not the version being watched for. */
        NONE,
        /** The version the viewer opened started in time. */
        OPENED,
        /** A version reached automatically started: the web app keeps it for its session. */
        SWITCHED,
    }

    private val tried = LinkedHashSet<String>()
    private var armedKey: String? = null
    private var autoKey: String? = null
    private var settledKey: String? = null

    /**
     * A version starts loading. [automatic]: the version [onTimeout] chose. The same version loaded again (cached
     * stream info dropped, decoder switch) keeps the running deadline, and one that already played is not watched again.
     */
    fun onStart(item: PlayItem, live: Boolean, catchup: Boolean, automatic: Boolean): Start {
        if (!live || catchup || item.variants.size < 2 || item.variants.none { it.key == item.key }) { reset(); return Start.OFF }
        if (automatic) {
            tried += item.key
            armedKey = item.key
            autoKey = item.key
            settledKey = null
            return Start.ARM
        }
        if (item.key == armedKey || item.key == settledKey) return Start.KEEP
        reset()
        tried += item.key
        armedKey = item.key
        return Start.ARM
    }

    /** The version [key] reached its first frame or started playing. */
    fun onPlaying(key: String): Settle {
        if (key != armedKey) return Settle.NONE
        armedKey = null
        settledKey = key
        return if (autoKey == key) { autoKey = null; Settle.SWITCHED } else Settle.OPENED
    }

    /** The deadline passed and [item] did not start: the next version to open, or null once every version was tried. */
    fun onTimeout(item: PlayItem): PlayVariant? {
        if (item.key != armedKey) return null
        tried += item.key
        val next = nextUntried(item.fallbackOrder(), item.key, tried)
        if (next == null) { armedKey = null; return null }
        return item.variants.firstOrNull { it.key == next }
    }

    /** Whether [key] is the version being watched for (opened, not started yet). */
    fun watching(key: String): Boolean = key == armedKey

    /** The player stopped (left, backgrounded, new request): the next start is a new opening. */
    fun cancel() = reset()

    private fun reset() {
        tried.clear()
        armedKey = null
        autoKey = null
        settledKey = null
    }

    companion object {
        /** Same value as VARIANT_AUTO_SWITCH_MS in packages/core/src/variants.ts. */
        const val AUTO_SWITCH_MS = 10_000L

        /**
         * Device test (TV, APK 8): channels that were only slow to start were switched before their first frame, again and
         * again. At the deadline a version that is visibly loading (data still arriving, no error or reconnect) gets more
         * time, checked every [RECHECK_MS], up to [MAX_WAIT_MS] after it was opened; only one stuck or failing gives way.
         * Same values as VARIANT_RECHECK_MS / VARIANT_MAX_WAIT_MS in packages/core/src/variants.ts.
         */
        const val RECHECK_MS = 5_000L
        const val MAX_WAIT_MS = 30_000L

        /** At a deadline: whether a version that has not started yet gets more time. */
        fun keepsWaiting(loading: Boolean, waitedMs: Long): Boolean = loading && waitedMs < MAX_WAIT_MS

        /** Following [order] from [current] (wrapping), the first key not tried yet; null when there is none. */
        fun nextUntried(order: List<String>, current: String, tried: Set<String>): String? {
            if (order.isEmpty()) return null
            val start = order.indexOf(current).coerceAtLeast(0)
            for (step in 1..order.size) {
                val k = order[(start + step) % order.size]
                if (k != current && k !in tried) return k
            }
            return null
        }
    }
}
