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
    /** App background (Obsidian) */
    val SemanticBackground = Color(0xFF090909)
    /** Base surface: rails, pills, cards at rest (Carbon) */
    val SemanticSurface = Color(0xFF141414)
    /** Elevated surface: sheets, popovers, focused rows */
    val SemanticSurfaceRaised = Color(0xFF1C1C1C)
    /** Highest surface: menus over sheets, pressed surfaces */
    val SemanticSurfaceHigh = Color(0xFF242424)
    /** Hairline divider (use sparingly: prefer spacing and surfaces) */
    val SemanticBorder = Color(0xFF262626)
    /** Ivory at 8%: card outlines on artwork */
    val SemanticBorderSubtle = Color(0x14F4F0E7)
    val SemanticTextPrimary = Color(0xFFF4F0E7)
    /** Warm grey: metadata, inactive tabs, captions */
    val SemanticTextSecondary = Color(0xFFA9A39A)
    /** Disabled labels and timestamps of past items */
    val SemanticTextTertiary = Color(0xFF898989)
    val SemanticTextOnAccent = Color(0xFF090909)
    val SemanticAccent = Color(0xFFD6B56E)
    val SemanticAccentPressed = Color(0xFF927442)
    /** Selected tab / segment fill (dark text on top) */
    val SemanticSelected = Color(0xFFF4F0E7)
    val SemanticTextOnSelected = Color(0xFF090909)
    /** Remote / keyboard focus ring (TV 3px + scale, phone 2px) */
    val SemanticFocusRing = Color(0xFFF4F0E7)
    /** Obsidian at 80% for player overlays */
    val SemanticScrim = Color(0xCC090909)
    /** Discreet red: LIVE badges and live progress only */
    val FunctionalLive = Color(0xFFE5484D)
    /** Errors */
    val FunctionalDanger = Color(0xFFE06C5A)
    /** Confirmations */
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
    val Xxxxl = 64.dp
}

object NexusRadius {
    val Sm = 8.dp
    val Md = 12.dp
    val Lg = 16.dp
    val Xl = 24.dp
    val Pill = 999.dp
}

object NexusSize {
    val SizeTouchTarget = 44.dp
    val SizeTabBar = 64.dp
    val SizePosterWidth = 128.dp
    val SizeChannelLogo = 44.dp
    val SizeAvatar = 36.dp
    val BorderHairline = 1.dp
    val BorderFocus = 2.dp
    val BorderFocusTv = 3.dp
}

object NexusMotion {
    const val FastMillis = 120
    const val FocusMillis = 160
    const val BaseMillis = 200
    const val SlowMillis = 360
    const val SplashMillis = 1600
}

/** Font families (Inter for the whole UI, Manrope for the wordmark only) are bound in NexusTheme via res/font. */
object NexusTypeScale {
    /** family: Inter */
    val Display = TextStyle(fontWeight = FontWeight(700), fontSize = 32.sp, lineHeight = 38.sp, letterSpacing = -0.6.sp)
    /** family: Inter */
    val Title1 = TextStyle(fontWeight = FontWeight(700), fontSize = 24.sp, lineHeight = 30.sp, letterSpacing = -0.4.sp)
    /** family: Inter */
    val Title2 = TextStyle(fontWeight = FontWeight(600), fontSize = 20.sp, lineHeight = 26.sp, letterSpacing = -0.2.sp)
    /** family: Inter */
    val Title3 = TextStyle(fontWeight = FontWeight(600), fontSize = 16.sp, lineHeight = 22.sp, letterSpacing = -0.1.sp)
    /** family: Inter */
    val Body = TextStyle(fontWeight = FontWeight(400), fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = 0.sp)
    /** family: Inter */
    val BodyStrong = TextStyle(fontWeight = FontWeight(600), fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = 0.sp)
    /** family: Inter */
    val Label = TextStyle(fontWeight = FontWeight(600), fontSize = 14.sp, lineHeight = 18.sp, letterSpacing = 0.sp)
    /** family: Inter */
    val Caption = TextStyle(fontWeight = FontWeight(500), fontSize = 12.sp, lineHeight = 16.sp, letterSpacing = 0.1.sp)
    /** family: Inter */
    val Overline = TextStyle(fontWeight = FontWeight(700), fontSize = 11.sp, lineHeight = 14.sp, letterSpacing = 1.4.sp)
}
