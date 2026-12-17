package app.nexus.player

/** Picture sizes the viewer can cycle through; AUTO is decided per video by [AspectLogic.autoMode]. */
object AspectLogic {
    /** Within this relative difference the video and the screen count as the same shape. */
    const val MATCH_TOLERANCE = 0.03f

    enum class Resolved { FIT, ZOOM, STRETCH }

    /**
     * Displayed aspect ratio of the video, honouring anamorphic pixels (pixelWidthHeightRatio); null while unknown.
     */
    fun videoAspect(width: Int, height: Int, pixelRatio: Float): Float? {
        if (width <= 0 || height <= 0) return null
        val par = if (pixelRatio.isFinite() && pixelRatio > 0f) pixelRatio else 1f
        return width * par / height
    }

    /**
     * AUTO: same shape as the view (±3%) → fill it (ZOOM crops at most ~3%, invisible); any other shape → FIT
     * (pillar- / letterbox). Never stretches. Unknown sizes → FIT.
     */
    fun autoMode(videoW: Int, videoH: Int, pixelRatio: Float, viewW: Int, viewH: Int): Resolved {
        val va = videoAspect(videoW, videoH, pixelRatio) ?: return Resolved.FIT
        if (viewW <= 0 || viewH <= 0) return Resolved.FIT
        val sa = viewW.toFloat() / viewH
        return if (kotlin.math.abs(va / sa - 1f) <= MATCH_TOLERANCE) Resolved.ZOOM else Resolved.FIT
    }

    fun resolve(pref: AspectPref, videoW: Int, videoH: Int, pixelRatio: Float, viewW: Int, viewH: Int): Resolved = when (pref) {
        AspectPref.AUTO -> autoMode(videoW, videoH, pixelRatio, viewW, viewH)
        AspectPref.FIT -> Resolved.FIT
        AspectPref.FILL -> Resolved.ZOOM
        AspectPref.STRETCH -> Resolved.STRETCH
    }

    /** The "picture" button cycles AUTO → FIT → FILL → STRETCH → AUTO. */
    fun next(pref: AspectPref): AspectPref = AspectPref.values()[(pref.ordinal + 1) % AspectPref.values().size]
}
