// Generated from packages/design-tokens/tokens.json — DO NOT EDIT. Run `npm run tokens`.

export const tokens = {
  "color": {
    "brand": {
      "obsidian": "#090909",
      "carbon": "#141414",
      "champagne": "#D6B56E",
      "antique": "#927442",
      "ivory": "#F4F0E7",
      "muted": "#898989"
    },
    "semantic": {
      "background": "#090909",
      "surface": "#141414",
      "surfaceRaised": "#1C1C1C",
      "surfaceHigh": "#242424",
      "border": "#262626",
      "borderSubtle": "#F4F0E714",
      "textPrimary": "#F4F0E7",
      "textSecondary": "#A9A39A",
      "textTertiary": "#898989",
      "textOnAccent": "#090909",
      "accent": "#D6B56E",
      "accentPressed": "#927442",
      "selected": "#F4F0E7",
      "textOnSelected": "#090909",
      "focusRing": "#F4F0E7",
      "scrim": "#090909CC"
    },
    "functional": {
      "live": "#E5484D",
      "danger": "#E06C5A",
      "success": "#7FA77A"
    }
  },
  "font": {
    "family": {
      "heading": "Inter",
      "body": "Inter",
      "brand": "Manrope"
    },
    "weight": {
      "regular": 400,
      "medium": 500,
      "semibold": 600,
      "bold": 700,
      "extrabold": 800
    }
  },
  "typography": {
    "display": {
      "fontFamily": "Inter",
      "fontWeight": 700,
      "fontSize": 32,
      "lineHeight": 38,
      "letterSpacing": -0.6
    },
    "title1": {
      "fontFamily": "Inter",
      "fontWeight": 700,
      "fontSize": 24,
      "lineHeight": 30,
      "letterSpacing": -0.4
    },
    "title2": {
      "fontFamily": "Inter",
      "fontWeight": 600,
      "fontSize": 20,
      "lineHeight": 26,
      "letterSpacing": -0.2
    },
    "title3": {
      "fontFamily": "Inter",
      "fontWeight": 600,
      "fontSize": 16,
      "lineHeight": 22,
      "letterSpacing": -0.1
    },
    "body": {
      "fontFamily": "Inter",
      "fontWeight": 400,
      "fontSize": 15,
      "lineHeight": 22,
      "letterSpacing": 0
    },
    "bodyStrong": {
      "fontFamily": "Inter",
      "fontWeight": 600,
      "fontSize": 15,
      "lineHeight": 22,
      "letterSpacing": 0
    },
    "label": {
      "fontFamily": "Inter",
      "fontWeight": 600,
      "fontSize": 14,
      "lineHeight": 18,
      "letterSpacing": 0
    },
    "caption": {
      "fontFamily": "Inter",
      "fontWeight": 500,
      "fontSize": 12,
      "lineHeight": 16,
      "letterSpacing": 0.1
    },
    "overline": {
      "fontFamily": "Inter",
      "fontWeight": 700,
      "fontSize": 11,
      "lineHeight": 14,
      "letterSpacing": 1.4
    }
  },
  "space": {
    "xxs": 2,
    "xs": 4,
    "sm": 8,
    "md": 12,
    "lg": 16,
    "xl": 24,
    "xxl": 32,
    "xxxl": 48,
    "xxxxl": 64
  },
  "radius": {
    "sm": 8,
    "md": 12,
    "lg": 16,
    "xl": 24,
    "pill": 999
  },
  "size": {
    "touchTarget": 44,
    "tabBar": 64,
    "posterWidth": 128,
    "channelLogo": 44,
    "avatar": 36
  },
  "border": {
    "hairline": 1,
    "focus": 2,
    "focusTv": 3
  },
  "shadow": {
    "sm": "0 1px 2px #00000066",
    "md": "0 8px 24px #00000059",
    "lg": "0 24px 64px #0000008C"
  },
  "motion": {
    "duration": {
      "fast": 120,
      "focus": 160,
      "base": 200,
      "slow": 360,
      "splash": 1600
    },
    "easing": {
      "standard": [
        0.2,
        0,
        0,
        1
      ],
      "decelerate": [
        0,
        0,
        0,
        1
      ],
      "accelerate": [
        0.3,
        0,
        1,
        1
      ]
    }
  },
  "scale": {
    "focus": 1.04,
    "pressed": 0.97
  },
  "opacity": {
    "disabled": 0.38,
    "pressed": 0.12,
    "hover": 0.06
  }
} as const;

export type NexusTokens = typeof tokens;

/** CSS custom property name for a token path, e.g. cssVar('color.brand.champagne'). */
export const cssVar = (path: string): string =>
  `var(--nx-${path.split('.').join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()})`;
