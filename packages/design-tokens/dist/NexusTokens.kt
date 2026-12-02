// Generated from packages/design-tokens/tokens.json — DO NOT EDIT. Run `npm run tokens`.
package app.nexus.designsystem

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object NexusColors {
    /** Obsidian Black — primary background */
    val BrandObsidian = Color(0xFF090909)
    /** Carbon — surfaces */
    val BrandCarbon = Color(0xFF141414)
    /** Champagne Gold — primary accent */
    val BrandChampagne = Color(0xFFD6B56E)
    /** Antique Gold — secondary accent, pressed states */
    val BrandAntique = Color(0xFF927442)
    /** Ivory — primary text */
    val BrandIvory = Color(0xFFF4F0E7)
    /** Muted Grey — secondary text */
    val BrandMuted = Color(0xFF898989)
    val SemanticBackground = Color(0xFF090909)
    val SemanticSurface = Color(0xFF141414)
    /** provisional — Carbon +3% lightness for sheets/cards */
    val SemanticSurfaceRaised = Color(0xFF1C1C1C)
    /** provisional — hairline dividers */
    val SemanticBorder = Color(0xFF262626)
    val SemanticTextPrimary = Color(0xFFF4F0E7)
    val SemanticTextSecondary = Color(0xFF898989)
    val SemanticTextOnAccent = Color(0xFF090909)
    val SemanticAccent = Color(0xFFD6B56E)
    val SemanticAccentPressed = Color(0xFF927442)
    val SemanticFocusRing = Color(0xFFD6B56E)
    /** Obsidian at 80% for player overlays */
    val SemanticScrim = Color(0xCC090909)
    /** provisional — LIVE indicator */
    val FunctionalLive = Color(0xFFC8503C)
    /** provisional — errors */
    val FunctionalDanger = Color(0xFFE06C5A)
    /** provisional — confirmations */
    val FunctionalSuccess = Color(0xFF7FA77A)
}

object NexusSpacing {
    val Xxs = 2.dp
    val Xs = 4.dp
    val Sm = 8.dp
    val Md = 12.dp
    val Lg = 16.dp
    val Xl = 24.dp
    val Xxl = 32.dp
    val Xxxl = 48.dp
}

object NexusRadius {
    val Sm = 6.dp
    val Md = 10.dp
    val Lg = 16.dp
    val Pill = 999.dp
}

object NexusSize {
    val SizeTouchTarget = 44.dp
    val SizeTabBar = 64.dp
    val SizePosterWidth = 128.dp
    val SizeChannelLogo = 44.dp
    val BorderHairline = 1.dp
    val BorderFocus = 2.dp
}

object NexusMotion {
    const val FastMillis = 120
    const val BaseMillis = 220
    const val SlowMillis = 420
    const val SplashMillis = 1600
}

/** Font families (Manrope headings, Inter body) are bound in NexusTheme via res/font. */
object NexusTypeScale {
    /** family: Manrope */
    val Display = TextStyle(fontWeight = FontWeight(700), fontSize = 32.sp, lineHeight = 38.sp, letterSpacing = -0.4.sp)
    /** family: Manrope */
    val Title1 = TextStyle(fontWeight = FontWeight(700), fontSize = 24.sp, lineHeight = 30.sp, letterSpacing = -0.2.sp)
    /** family: Manrope */
    val Title2 = TextStyle(fontWeight = FontWeight(600), fontSize = 19.sp, lineHeight = 24.sp, letterSpacing = 0.sp)
    /** family: Manrope */
    val Title3 = TextStyle(fontWeight = FontWeight(600), fontSize = 16.sp, lineHeight = 22.sp, letterSpacing = 0.sp)
    /** family: Inter */
    val Body = TextStyle(fontWeight = FontWeight(400), fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = 0.sp)
    /** family: Inter */
    val BodyStrong = TextStyle(fontWeight = FontWeight(600), fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = 0.sp)
    /** family: Inter */
    val Caption = TextStyle(fontWeight = FontWeight(500), fontSize = 12.sp, lineHeight = 16.sp, letterSpacing = 0.2.sp)
    /** family: Manrope */
    val Overline = TextStyle(fontWeight = FontWeight(700), fontSize = 11.sp, lineHeight = 14.sp, letterSpacing = 1.6.sp)
}
