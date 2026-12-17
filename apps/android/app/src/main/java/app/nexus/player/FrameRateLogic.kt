package app.nexus.player

import kotlin.math.abs
import kotlin.math.roundToInt

/** Auto frame rate setting (Settings → Player, shown only when supported). */
enum class AutoFrameRate { OFF, SEAMLESS, ALWAYS }

/** A display mode, copied from android.view.Display.Mode so the selection logic stays pure. */
data class DisplayModeInfo(val id: Int, val width: Int, val height: Int, val refreshRate: Float)

/**
 * Display-mode selection for auto frame rate (Phase 4.5). Pure: unit-tested on the JVM.
 * Android 11+ uses Surface.setFrameRate (the system picks the mode); before that the player asks for a
 * display mode with WindowManager.LayoutParams.preferredDisplayModeId, chosen here.
 */
object FrameRateLogic {
    /** Frame rates outside this range are bogus metadata, not video. */
    const val MIN_FPS = 10f
    const val MAX_FPS = 121f
    /** Relative tolerance: 23.976 matches 24 Hz ×, 59.94 matches 60 Hz (NTSC rates within 0.1 %). */
    private const val TOLERANCE = 0.002f

    fun isUsableFps(fps: Float) = !fps.isNaN() && fps in MIN_FPS..MAX_FPS

    /** How well a refresh rate shows a frame rate: 1 = exact, n = each frame shown n times, null = judder. */
    fun multiple(refresh: Float, fps: Float): Int? {
        if (!isUsableFps(fps) || refresh <= 0f) return null
        val ratio = refresh / fps
        val n = ratio.roundToInt()
        if (n < 1) return null
        return if (abs(ratio - n) <= n * TOLERANCE * 2 + TOLERANCE) n else null
    }

    /**
     * The mode to switch to for [fps]: same resolution as [current], a refresh rate that is an integer
     * multiple of the frame rate, preferring the lowest multiple (24 Hz over 48 Hz over 120 Hz for 24 fps).
     * Null when the current mode already fits, when nothing fits, or when the frame rate is unknown.
     */
    fun pickMode(modes: List<DisplayModeInfo>, current: DisplayModeInfo, fps: Float): DisplayModeInfo? {
        if (!isUsableFps(fps)) return null
        val candidates = modes.filter { it.width == current.width && it.height == current.height }
            .mapNotNull { m -> multiple(m.refreshRate, fps)?.let { m to it } }
        if (candidates.isEmpty()) return null
        val best = candidates.minWith(compareBy<Pair<DisplayModeInfo, Int>> { it.second }.thenBy { abs(it.first.refreshRate - fps * it.second) }).first
        val currentMultiple = multiple(current.refreshRate, fps)
        // Already smooth and no better (lower) multiple available: do not switch for nothing.
        if (currentMultiple != null && currentMultiple <= (multiple(best.refreshRate, fps) ?: Int.MAX_VALUE)) return null
        return if (best.id == current.id) null else best
    }

    /** True when the display offers more than one refresh rate at its current resolution. */
    fun supportsSwitching(modes: List<DisplayModeInfo>, current: DisplayModeInfo): Boolean =
        modes.filter { it.width == current.width && it.height == current.height }
            .map { (it.refreshRate * 100).roundToInt() }.distinct().size > 1
}
