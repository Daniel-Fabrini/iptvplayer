package app.nexus.player

import kotlin.math.abs
import kotlin.math.roundToInt

/** Whether the player locks to landscape (either way, following the sensor): touch phones/tablets only, never TV. */
fun shouldForceLandscape(isTv: Boolean, hasTouchscreen: Boolean): Boolean = !isTv && hasTouchscreen

/** Which half of the screen a vertical swipe adjusts. */
enum class SwipeTarget { NONE, BRIGHTNESS, VOLUME }

/**
 * Vertical swipe gestures on the phone player (pure maths, unit-tested):
 *  - left half → screen brightness of this window, right half → media volume;
 *  - a touch that starts in a system-gesture edge, or in the top/bottom bands where the title bar and the
 *    seek bar live, is never a swipe (system Back / notification shade / seeking keep working);
 *  - the swipe only engages once the finger moved [slopPx] mostly vertically, so a tap (show / hide the
 *    controls) and horizontal drags are left to the PlayerView;
 *  - the level follows the finger: moving [travelFraction] of the screen height covers the full range.
 */
class SwipeGesture(
    private val width: Int,
    private val height: Int,
    private val slopPx: Float,
    private val edgeLeft: Int = 0,
    private val edgeRight: Int = 0,
    private val edgeTop: Int = 0,
    private val edgeBottom: Int = 0,
    private val excludeTopPx: Int = 0,
    private val excludeBottomPx: Int = 0,
    private val travelFraction: Float = 0.6f,
) {
    var target = SwipeTarget.NONE; private set
    /** True once the touch became a brightness/volume swipe: the rest of the touch belongs to it. */
    var engaged = false; private set
    private var candidate = SwipeTarget.NONE
    private var startX = 0f
    private var startY = 0f
    private var startLevel = 0f

    /** Finger down at (x, y) with the current level (0..1) of each target. */
    fun down(x: Float, y: Float) {
        engaged = false
        target = SwipeTarget.NONE
        startX = x; startY = y
        candidate = when {
            width <= 0 || height <= 0 -> SwipeTarget.NONE
            x < edgeLeft || x > width - edgeRight -> SwipeTarget.NONE
            y < maxOf(edgeTop, excludeTopPx) || y > height - maxOf(edgeBottom, excludeBottomPx) -> SwipeTarget.NONE
            x < width / 2f -> SwipeTarget.BRIGHTNESS
            else -> SwipeTarget.VOLUME
        }
    }

    /**
     * Finger moved to (x, y). [levelAtStart] gives the level of a target when the swipe engages.
     * Returns the new level (0..1) while engaged, or null while the touch is not (yet) a swipe.
     */
    fun move(x: Float, y: Float, levelAtStart: (SwipeTarget) -> Float): Float? {
        if (candidate == SwipeTarget.NONE) return null
        val dx = x - startX
        val dy = y - startY
        if (!engaged) {
            if (abs(dy) < slopPx || abs(dy) < abs(dx) * 1.5f) {
                // Clearly horizontal: this touch is not ours (seek / other drags).
                if (abs(dx) >= slopPx && abs(dx) > abs(dy)) candidate = SwipeTarget.NONE
                return null
            }
            engaged = true
            target = candidate
            startLevel = levelAtStart(target).coerceIn(0f, 1f)
            // Start from where the finger is now, so engaging does not jump by the slop.
            startY = y
            return startLevel
        }
        return levelFor(startLevel, startY - y)
    }

    /** Finger lifted or the touch cancelled. Returns whether the touch was a swipe (consume it). */
    fun up(): Boolean {
        val was = engaged
        engaged = false
        candidate = SwipeTarget.NONE
        target = SwipeTarget.NONE
        return was
    }

    /** Level after moving the finger up by [upPx] (negative = down) from [start]. */
    fun levelFor(start: Float, upPx: Float): Float = (start + upPx / (height * travelFraction)).coerceIn(0f, 1f)
}

/** Volume index for a 0..1 level on a stream with [max] steps. */
fun volumeIndex(level: Float, max: Int): Int = (level.coerceIn(0f, 1f) * max).roundToInt().coerceIn(0, max)

/** 0..1 level of a volume index. */
fun volumeLevel(index: Int, max: Int): Float = if (max <= 0) 0f else (index.toFloat() / max).coerceIn(0f, 1f)

/** Window brightness for a 0..1 level: never fully black (the screen must stay usable). */
fun brightnessFor(level: Float): Float = level.coerceIn(0f, 1f).coerceAtLeast(MIN_BRIGHTNESS)

/** 0..1 level of the current window brightness; a negative value means "follow the system" ([systemLevel]). */
fun brightnessLevel(windowBrightness: Float, systemLevel: Float): Float =
    if (windowBrightness < 0f) systemLevel.coerceIn(0f, 1f) else windowBrightness.coerceIn(0f, 1f)

const val MIN_BRIGHTNESS = 0.02f
