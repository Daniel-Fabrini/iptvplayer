package app.nexus.player

/**
 * Live EPG info bar (cable-box banner at the bottom of the player): what to show for the playing
 * channel at a given instant. Pure: times are formatted by the caller-supplied [InfoBarText.time]
 * so this stays testable on the JVM. Never invents a programme; rows without guide data are null.
 */
data class InfoBarSlot(val title: String, val time: String)

data class InfoBar(
    /** Channel number as shown ("2259"), or null when the list has none. */
    val number: String?,
    val name: String,
    val now: InfoBarSlot?,
    /** Progress of the current programme, 0..1000 (ProgressBar max). */
    val progress: Int,
    /** Whole minutes left in the current programme, or null. */
    val minutesLeft: Int?,
    val next: InfoBarSlot?,
)

/** Formats one epoch-ms instant as a short local clock time ("21:30"). */
fun interface InfoBarText { fun time(epochMs: Long): String }

/** "21:30–22:15": start and end separated by an en dash. */
fun slotTime(start: Long, stop: Long, fmt: InfoBarText): String = "${fmt.time(start)}–${fmt.time(stop)}"

/** Minutes left (rounded up, at least 1 while it is on), or null with no current programme. */
fun minutesLeft(p: GuideProgramme?, at: Long): Int? {
    if (p == null || at >= p.stop) return null
    return ((p.stop - at + 59_999) / 60_000).toInt().coerceAtLeast(1)
}

/** The banner for a live item; null for VOD (no banner) or a missing item. */
fun infoBarFor(live: Boolean, item: PlayItem?, fallbackName: String, at: Long, fmt: InfoBarText): InfoBar? {
    if (!live || item == null) return null
    val g = guideAt(item.programmes, at)
    return InfoBar(
        number = item.number?.toString(),
        name = item.title.ifBlank { fallbackName },
        now = g.now?.let { InfoBarSlot(it.title, slotTime(it.start, it.stop, fmt)) },
        progress = if (g.now != null) (g.progress * 1000).toInt().coerceIn(0, 1000) else 0,
        minutesLeft = minutesLeft(g.now, at),
        next = g.next?.let { InfoBarSlot(it.title, slotTime(it.start, it.stop, fmt)) },
    )
}
