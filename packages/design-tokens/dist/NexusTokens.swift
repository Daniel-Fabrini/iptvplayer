// Generated from packages/design-tokens/tokens.json — DO NOT EDIT. Run `npm run tokens`.

import SwiftUI

public extension Color {
    /// Obsidian Black — primary background
    static let nexusBrandObsidian = Color(.sRGB, red: 0.0353, green: 0.0353, blue: 0.0353, opacity: 1.0000)
    /// Carbon — surfaces
    static let nexusBrandCarbon = Color(.sRGB, red: 0.0784, green: 0.0784, blue: 0.0784, opacity: 1.0000)
    /// Champagne Gold — primary accent
    static let nexusBrandChampagne = Color(.sRGB, red: 0.8392, green: 0.7098, blue: 0.4314, opacity: 1.0000)
    /// Antique Gold — secondary accent, pressed states
    static let nexusBrandAntique = Color(.sRGB, red: 0.5725, green: 0.4549, blue: 0.2588, opacity: 1.0000)
    /// Ivory — primary text
    static let nexusBrandIvory = Color(.sRGB, red: 0.9569, green: 0.9412, blue: 0.9059, opacity: 1.0000)
    /// Muted Grey — secondary text
    static let nexusBrandMuted = Color(.sRGB, red: 0.5373, green: 0.5373, blue: 0.5373, opacity: 1.0000)
    /// App background (Obsidian)
    static let nexusSemanticBackground = Color(.sRGB, red: 0.0353, green: 0.0353, blue: 0.0353, opacity: 1.0000)
    /// Base surface: rails, pills, cards at rest (Carbon)
    static let nexusSemanticSurface = Color(.sRGB, red: 0.0784, green: 0.0784, blue: 0.0784, opacity: 1.0000)
    /// Elevated surface: sheets, popovers, focused rows
    static let nexusSemanticSurfaceRaised = Color(.sRGB, red: 0.1098, green: 0.1098, blue: 0.1098, opacity: 1.0000)
    /// Highest surface: menus over sheets, pressed surfaces
    static let nexusSemanticSurfaceHigh = Color(.sRGB, red: 0.1412, green: 0.1412, blue: 0.1412, opacity: 1.0000)
    /// Hairline divider (use sparingly: prefer spacing and surfaces)
    static let nexusSemanticBorder = Color(.sRGB, red: 0.1490, green: 0.1490, blue: 0.1490, opacity: 1.0000)
    /// Ivory at 8%: card outlines on artwork
    static let nexusSemanticBorderSubtle = Color(.sRGB, red: 0.9569, green: 0.9412, blue: 0.9059, opacity: 0.0784)
    static let nexusSemanticTextPrimary = Color(.sRGB, red: 0.9569, green: 0.9412, blue: 0.9059, opacity: 1.0000)
    /// Warm grey: metadata, inactive tabs, captions
    static let nexusSemanticTextSecondary = Color(.sRGB, red: 0.6627, green: 0.6392, blue: 0.6039, opacity: 1.0000)
    /// Disabled labels and timestamps of past items
    static let nexusSemanticTextTertiary = Color(.sRGB, red: 0.5373, green: 0.5373, blue: 0.5373, opacity: 1.0000)
    static let nexusSemanticTextOnAccent = Color(.sRGB, red: 0.0353, green: 0.0353, blue: 0.0353, opacity: 1.0000)
    static let nexusSemanticAccent = Color(.sRGB, red: 0.8392, green: 0.7098, blue: 0.4314, opacity: 1.0000)
    static let nexusSemanticAccentPressed = Color(.sRGB, red: 0.5725, green: 0.4549, blue: 0.2588, opacity: 1.0000)
    /// Selected tab / segment fill (dark text on top)
    static let nexusSemanticSelected = Color(.sRGB, red: 0.9569, green: 0.9412, blue: 0.9059, opacity: 1.0000)
    static let nexusSemanticTextOnSelected = Color(.sRGB, red: 0.0353, green: 0.0353, blue: 0.0353, opacity: 1.0000)
    /// Remote / keyboard focus ring (TV 3px + scale, phone 2px)
    static let nexusSemanticFocusRing = Color(.sRGB, red: 0.9569, green: 0.9412, blue: 0.9059, opacity: 1.0000)
    /// Obsidian at 80% for player overlays
    static let nexusSemanticScrim = Color(.sRGB, red: 0.0353, green: 0.0353, blue: 0.0353, opacity: 0.8000)
    /// Discreet red: LIVE badges and live progress only
    static let nexusFunctionalLive = Color(.sRGB, red: 0.8980, green: 0.2824, blue: 0.3020, opacity: 1.0000)
    /// Errors
    static let nexusFunctionalDanger = Color(.sRGB, red: 0.8784, green: 0.4235, blue: 0.3529, opacity: 1.0000)
    /// Confirmations
    static let nexusFunctionalSuccess = Color(.sRGB, red: 0.4980, green: 0.6549, blue: 0.4784, opacity: 1.0000)
}

public enum NexusSpacing {
    public static let xxs: CGFloat = 2
    public static let xs: CGFloat = 4
    public static let sm: CGFloat = 8
    public static let md: CGFloat = 12
    public static let lg: CGFloat = 16
    public static let xl: CGFloat = 24
    public static let xxl: CGFloat = 32
    public static let xxxl: CGFloat = 48
    public static let xxxxl: CGFloat = 64
}

public enum NexusRadius {
    public static let sm: CGFloat = 8
    public static let md: CGFloat = 12
    public static let lg: CGFloat = 16
    public static let xl: CGFloat = 24
    public static let pill: CGFloat = 999
}

public enum NexusSize {
    public static let sizeTouchTarget: CGFloat = 44
    public static let sizeTabBar: CGFloat = 64
    public static let sizePosterWidth: CGFloat = 128
    public static let sizeChannelLogo: CGFloat = 44
    public static let sizeAvatar: CGFloat = 36
    public static let borderHairline: CGFloat = 1
    public static let borderFocus: CGFloat = 2
    public static let borderFocusTv: CGFloat = 3
}

public enum NexusMotion {
    public static let fast: Double = 0.120
    public static let focus: Double = 0.160
    public static let base: Double = 0.200
    public static let slow: Double = 0.360
    public static let splash: Double = 1.600
}

public struct NexusTextStyle {
    public let fontName: String
    public let size: CGFloat
    public let weight: Font.Weight
    public let lineHeight: CGFloat
    public let tracking: CGFloat
    /// Uses the bundled Inter variable font (Manrope: wordmark only) and scales with Dynamic Type.
    public var font: Font { .custom(fontName, size: size).weight(weight) }
}

public enum NexusTypeScale {
    public static let display = NexusTextStyle(fontName: "Inter", size: 32, weight: .bold, lineHeight: 38, tracking: -0.6)
    public static let title1 = NexusTextStyle(fontName: "Inter", size: 24, weight: .bold, lineHeight: 30, tracking: -0.4)
    public static let title2 = NexusTextStyle(fontName: "Inter", size: 20, weight: .semibold, lineHeight: 26, tracking: -0.2)
    public static let title3 = NexusTextStyle(fontName: "Inter", size: 16, weight: .semibold, lineHeight: 22, tracking: -0.1)
    public static let body = NexusTextStyle(fontName: "Inter", size: 15, weight: .regular, lineHeight: 22, tracking: 0)
    public static let bodyStrong = NexusTextStyle(fontName: "Inter", size: 15, weight: .semibold, lineHeight: 22, tracking: 0)
    public static let label = NexusTextStyle(fontName: "Inter", size: 14, weight: .semibold, lineHeight: 18, tracking: 0)
    public static let caption = NexusTextStyle(fontName: "Inter", size: 12, weight: .medium, lineHeight: 16, tracking: 0.1)
    public static let overline = NexusTextStyle(fontName: "Inter", size: 11, weight: .bold, lineHeight: 14, tracking: 1.4)
}
