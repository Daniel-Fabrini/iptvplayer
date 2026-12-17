package app.nexus.player

/*
 * Pure player logic (no Android dependencies), unit-tested on the JVM:
 * error classification and recovery planning, numeric channel entry, debounced zapping,
 * mini-guide now/next, timeshift (DVR) detection and autoplay of the next episode.
 */

/** Media3 `PlaybackException.ERROR_CODE_*` values used by the classifier (a unit test asserts they match Media3). */
object MediaErrorCodes {
    const val UNSPECIFIED = 1000
    const val REMOTE_ERROR = 1001
    const val BEHIND_LIVE_WINDOW = 1002
    const val TIMEOUT = 1003
    const val IO_UNSPECIFIED = 2000
    const val IO_NETWORK_CONNECTION_FAILED = 2001
    const val IO_NETWORK_CONNECTION_TIMEOUT = 2002
    const val IO_INVALID_HTTP_CONTENT_TYPE = 2003
    const val IO_BAD_HTTP_STATUS = 2004
    const val IO_FILE_NOT_FOUND = 2005
    const val IO_CLEARTEXT_NOT_PERMITTED = 2007
    const val IO_READ_POSITION_OUT_OF_RANGE = 2008
    const val PARSING_CONTAINER_MALFORMED = 3001
    const val PARSING_MANIFEST_MALFORMED = 3002
    const val PARSING_CONTAINER_UNSUPPORTED = 3003
    const val PARSING_MANIFEST_UNSUPPORTED = 3004
    const val DECODER_INIT_FAILED = 4001
    const val DECODER_QUERY_FAILED = 4002
    const val DECODING_FAILED = 4003
    const val DECODING_FORMAT_EXCEEDS_CAPABILITIES = 4004
    const val DECODING_FORMAT_UNSUPPORTED = 4005
    const val DECODING_RESOURCES_RECLAIMED = 4006
    const val AUDIO_TRACK_INIT_FAILED = 5001
    const val AUDIO_TRACK_WRITE_FAILED = 5002
    const val DRM_FIRST = 6000
    const val DRM_LAST = 6999
}

/** Who is responsible for a failure, so the message never blames the player for a provider problem. */
enum class ErrorSource { PROVIDER, NETWORK, PLAYER, UNKNOWN }

/** Archive-specific reading of a failure while playing a catch-up programme. */
enum class CatchupFailure { REFUSED, GONE, TIMEOUT, SERVER }

/** Null when the cause is not archive-specific (decoder, format…): the generic message applies. */
fun catchupFailure(cause: PlaybackCause): CatchupFailure? = when (cause) {
    PlaybackCause.ACCESS_DENIED -> CatchupFailure.REFUSED
    PlaybackCause.NOT_FOUND -> CatchupFailure.GONE
    PlaybackCause.NETWORK, PlaybackCause.SLOW_START -> CatchupFailure.TIMEOUT
    PlaybackCause.SERVER_ERROR, PlaybackCause.BAD_MANIFEST, PlaybackCause.STREAM_ENDED -> CatchupFailure.SERVER
    else -> null
}

/** Why playback stopped. `recoverable` failures are retried with backoff; the others show a final message. */
enum class PlaybackCause(val source: ErrorSource, val recoverable: Boolean) {
    /** Live: the playhead fell out of the live window. Seek to the live edge and prepare again. */
    BEHIND_LIVE_WINDOW(ErrorSource.UNKNOWN, true),
    /** HTTP 401/403: credentials expired, account disabled or connection limit reached. */
    ACCESS_DENIED(ErrorSource.PROVIDER, false),
    /** HTTP 404/410: the provider no longer serves this stream. */
    NOT_FOUND(ErrorSource.PROVIDER, false),
    /** HTTP 5xx (and other unexpected statuses): the provider's server failed. */
    SERVER_ERROR(ErrorSource.PROVIDER, true),
    /** Empty or invalid playlist/manifest, or an HTML page instead of a stream. */
    BAD_MANIFEST(ErrorSource.PROVIDER, true),
    /** The live stream ended unexpectedly (treated as a drop). */
    STREAM_ENDED(ErrorSource.PROVIDER, true),
    /** DNS, refused connection, timeout, connection reset. */
    NETWORK(ErrorSource.NETWORK, true),
    /** Nothing played within the start timeout. */
    SLOW_START(ErrorSource.NETWORK, true),
    /** The decoder failed; re-prepare, then try the other decoder preference. */
    DECODER(ErrorSource.PLAYER, true),
    /** Container, codec or DRM this device / player cannot play. */
    UNSUPPORTED(ErrorSource.PLAYER, false),
    UNKNOWN(ErrorSource.UNKNOWN, true),
}

/** Maps a Media3 error code (and the HTTP status when there was one) to a cause. */
fun classifyPlaybackError(errorCode: Int, httpStatus: Int?): PlaybackCause = when (errorCode) {
    MediaErrorCodes.BEHIND_LIVE_WINDOW -> PlaybackCause.BEHIND_LIVE_WINDOW
    MediaErrorCodes.IO_BAD_HTTP_STATUS -> when (httpStatus) {
        401, 403 -> PlaybackCause.ACCESS_DENIED
        404, 410 -> PlaybackCause.NOT_FOUND
        else -> PlaybackCause.SERVER_ERROR
    }
    MediaErrorCodes.IO_FILE_NOT_FOUND -> PlaybackCause.NOT_FOUND
    MediaErrorCodes.IO_INVALID_HTTP_CONTENT_TYPE,
    MediaErrorCodes.PARSING_MANIFEST_MALFORMED,
    MediaErrorCodes.PARSING_CONTAINER_MALFORMED -> PlaybackCause.BAD_MANIFEST
    MediaErrorCodes.IO_UNSPECIFIED,
    MediaErrorCodes.IO_NETWORK_CONNECTION_FAILED,
    MediaErrorCodes.IO_NETWORK_CONNECTION_TIMEOUT,
    MediaErrorCodes.IO_READ_POSITION_OUT_OF_RANGE,
    MediaErrorCodes.TIMEOUT -> PlaybackCause.NETWORK
    MediaErrorCodes.IO_CLEARTEXT_NOT_PERMITTED,
    MediaErrorCodes.PARSING_CONTAINER_UNSUPPORTED,
    MediaErrorCodes.PARSING_MANIFEST_UNSUPPORTED,
    MediaErrorCodes.DECODING_FORMAT_EXCEEDS_CAPABILITIES,
    MediaErrorCodes.DECODING_FORMAT_UNSUPPORTED -> PlaybackCause.UNSUPPORTED
    MediaErrorCodes.DECODER_INIT_FAILED,
    MediaErrorCodes.DECODER_QUERY_FAILED,
    MediaErrorCodes.DECODING_FAILED,
    MediaErrorCodes.DECODING_RESOURCES_RECLAIMED,
    MediaErrorCodes.AUDIO_TRACK_INIT_FAILED,
    MediaErrorCodes.AUDIO_TRACK_WRITE_FAILED -> PlaybackCause.DECODER
    in MediaErrorCodes.DRM_FIRST..MediaErrorCodes.DRM_LAST -> PlaybackCause.UNSUPPORTED
    else -> PlaybackCause.UNKNOWN
}

/** Text of the final error panel: says whose problem it is (device internet, provider, or this device's player). */
enum class ErrorMessage {
    ACCESS_DENIED, NOT_FOUND, SERVER, BAD_MANIFEST, STREAM_ENDED,
    DEVICE_OFFLINE, PROVIDER_UNREACHABLE, SLOW_START, DECODER, UNSUPPORTED, UNKNOWN,
}

data class ErrorPanel(val source: ErrorSource, val message: ErrorMessage)

/**
 * A connection failure is only the device's fault when the device itself has no network; with the
 * device online, a stream that can't be reached means the provider's server is down or unreachable.
 */
fun errorPanel(cause: PlaybackCause, deviceOffline: Boolean): ErrorPanel = when (cause) {
    PlaybackCause.NETWORK, PlaybackCause.SLOW_START ->
        if (deviceOffline) ErrorPanel(ErrorSource.NETWORK, ErrorMessage.DEVICE_OFFLINE)
        else ErrorPanel(ErrorSource.PROVIDER, if (cause == PlaybackCause.NETWORK) ErrorMessage.PROVIDER_UNREACHABLE else ErrorMessage.SLOW_START)
    PlaybackCause.ACCESS_DENIED -> ErrorPanel(cause.source, ErrorMessage.ACCESS_DENIED)
    PlaybackCause.NOT_FOUND -> ErrorPanel(cause.source, ErrorMessage.NOT_FOUND)
    PlaybackCause.SERVER_ERROR -> ErrorPanel(cause.source, ErrorMessage.SERVER)
    PlaybackCause.BAD_MANIFEST -> ErrorPanel(cause.source, ErrorMessage.BAD_MANIFEST)
    PlaybackCause.STREAM_ENDED -> ErrorPanel(cause.source, ErrorMessage.STREAM_ENDED)
    PlaybackCause.DECODER -> ErrorPanel(cause.source, ErrorMessage.DECODER)
    PlaybackCause.UNSUPPORTED -> ErrorPanel(cause.source, ErrorMessage.UNSUPPORTED)
    PlaybackCause.BEHIND_LIVE_WINDOW, PlaybackCause.UNKNOWN -> ErrorPanel(cause.source, ErrorMessage.UNKNOWN)
}

/** What the player does next after a failure. */
sealed class RecoveryAction {
    /** Live window overrun: seek to the default (live) position and prepare again, no retry spent. */
    object SeekToLiveEdge : RecoveryAction()
    /** Prepare again after `delayMs` (shown as "Reconnecting… attempt n/N"). */
    data class Retry(val delayMs: Long, val attempt: Int, val max: Int) : RecoveryAction()
    /** First decoder failure: prepare again with the same decoder. */
    object ReprepareDecoder : RecoveryAction()
    /** Second decoder failure: rebuild the player with the other decoder preference. */
    object SwitchDecoder : RecoveryAction()
    /** No network: wait for it to come back (the network callback resumes playback). */
    object WaitForNetwork : RecoveryAction()
    /** Definitive: show the final message with Retry. */
    data class GiveUp(val cause: PlaybackCause) : RecoveryAction()
}

/**
 * Bounded recovery: exponential backoff up to [maxRetries] reconnects, at most [maxLiveEdgeSeeks]
 * live-edge seeks and two decoder recoveries, then a definitive error. [healthy] resets the budget
 * once playback has run without trouble for a while, so a stream that keeps failing can never loop forever.
 */
class RecoveryPlanner(maxRetries: Int = 5, baseMs: Long = 1_000, capMs: Long = 16_000, private val maxLiveEdgeSeeks: Int = 3) {
    private val retry = RetryPolicy(maxRetries, baseMs, capMs)
    private var decoderFailures = 0
    private var liveEdgeSeeks = 0

    val attempts get() = retry.attempts
    val max get() = retry.max

    fun onError(cause: PlaybackCause, offline: Boolean): RecoveryAction {
        if (cause == PlaybackCause.BEHIND_LIVE_WINDOW && liveEdgeSeeks < maxLiveEdgeSeeks) {
            liveEdgeSeeks++
            return RecoveryAction.SeekToLiveEdge
        }
        if (!cause.recoverable) return RecoveryAction.GiveUp(cause)
        if (offline && cause.source != ErrorSource.PLAYER) return RecoveryAction.WaitForNetwork
        if (cause == PlaybackCause.DECODER) {
            decoderFailures++
            return when (decoderFailures) {
                1 -> RecoveryAction.ReprepareDecoder
                2 -> RecoveryAction.SwitchDecoder
                else -> RecoveryAction.GiveUp(cause)
            }
        }
        val delay = retry.next() ?: return RecoveryAction.GiveUp(cause)
        return RecoveryAction.Retry(delay, retry.attempts, retry.max)
    }

    /** Playback has been healthy for a while: the next failure starts a fresh budget. */
    fun healthy() { retry.reset(); liveEdgeSeeks = 0; decoderFailures = 0 }

    /** New stream or manual retry. */
    fun reset() = healthy()
}

/** Wraps an index into 0 until size. */
fun wrapIndex(i: Int, size: Int): Int = if (size <= 0) 0 else ((i % size) + size) % size

/** Index of the item with this channel number in the scoped list, or -1 (never looks outside the list). */
fun indexOfChannelNumber(numbers: List<Int?>, number: Int): Int = numbers.indexOfFirst { it == number }

/**
 * Numeric channel entry: up to [maxDigits] digits (1–99999). The caller commits after a short timeout
 * or on OK/Enter, and removes the last digit on Delete/Back (removing the last one closes the box).
 */
class NumberEntry(private val maxDigits: Int = 5) {
    var digits: String = ""
        private set
    val isOpen get() = digits.isNotEmpty()

    /** Adds a digit; false when the entry is full or the value is not a digit. */
    fun press(digit: Int): Boolean {
        if (digit !in 0..9 || digits.length >= maxDigits) return false
        digits += digit
        return true
    }

    /** Removes the last digit; returns whether the entry is still open. */
    fun backspace(): Boolean {
        digits = digits.dropLast(1)
        return isOpen
    }

    /** The entered number (null when empty or 0) and closes the entry. */
    fun commit(): Int? {
        val n = digits.toIntOrNull()
        digits = ""
        return n?.takeIf { it > 0 }
    }

    fun cancel() { digits = "" }
}

/**
 * Debounced zapping: each press moves the target immediately (shown on screen) and pushes the switch
 * back by [delayMs]; only the final target is played, so rapid presses never start overlapping loads.
 */
class ZapController(private val delayMs: Long = 400) {
    var target: Int? = null
        private set
    private var deadline = 0L
    val pending get() = target != null

    fun press(current: Int, delta: Int, size: Int, now: Long): Int {
        val next = wrapIndex((target ?: current) + delta, size)
        target = next
        deadline = now + delayMs
        return next
    }

    /** The index to play once no press arrived for [delayMs], else null. Clears the target when due. */
    fun poll(now: Long): Int? {
        val t = target ?: return null
        if (now < deadline) return null
        target = null
        return t
    }

    fun cancel() { target = null }
}

/** One programme of the mini-guide (epoch ms). */
data class GuideProgramme(val title: String, val start: Long, val stop: Long)

data class GuideNow(val now: GuideProgramme?, val next: GuideProgramme?, val later: List<GuideProgramme>, val progress: Float)

/** Current programme, next one and the rest still to come; never invents anything when the list is empty. */
fun guideAt(programmes: List<GuideProgramme>, at: Long): GuideNow {
    val upcoming = programmes.filter { it.stop > at }.sortedBy { it.start }
    val now = upcoming.firstOrNull()?.takeIf { it.start <= at }
    val rest = if (now != null) upcoming.drop(1) else upcoming
    val progress = now?.let { ((at - it.start).toFloat() / (it.stop - it.start).coerceAtLeast(1)).coerceIn(0f, 1f) } ?: 0f
    return GuideNow(now, rest.firstOrNull(), rest.drop(1), progress)
}

/** Timeshift controls only for a live stream that exposes a real seekable window of at least [minWindowMs]. */
fun hasDvrWindow(live: Boolean, dynamic: Boolean, seekable: Boolean, windowDurationMs: Long, minWindowMs: Long = 120_000): Boolean =
    live && dynamic && seekable && windowDurationMs >= minWindowMs

/** "Back to live" only once the viewer is noticeably behind the live edge. */
fun isBehindLive(liveOffsetMs: Long, targetOffsetMs: Long = 10_000, slackMs: Long = 15_000): Boolean =
    liveOffsetMs >= 0 && liveOffsetMs > targetOffsetMs + slackMs

/** Next item to autoplay when a VOD item ends (episodes), or null. Live never auto-advances. */
fun nextAutoplayIndex(live: Boolean, autoNext: Boolean, index: Int, size: Int): Int? =
    if (!live && autoNext && index + 1 < size) index + 1 else null
