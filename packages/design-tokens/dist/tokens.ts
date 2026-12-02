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
      "border": "#262626",
      "textPrimary": "#F4F0E7",
      "textSecondary": "#898989",
      "textOnAccent": "#090909",
      "accent": "#D6B56E",
      "accentPressed": "#927442",
      "focusRing": "#D6B56E",
      "scrim": "#090909CC"
    },
    "functional": {
      "live": "#C8503C",
      "danger": "#E06C5A",
      "success": "#7FA77A"
    }
  },
  "font": {
    "family": {
      "heading": "Manrope",
      "body": "Inter"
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
      "fontFamily": "Manrope",
      "fontWeight": 700,
      "fontSize": 32,
      "lineHeight": 38,
      "letterSpacing": -0.4
    },
    "title1": {
      "fontFamily": "Manrope",
      "fontWeight": 700,
      "fontSize": 24,
      "lineHeight": 30,
      "letterSpacing": -0.2
    },
    "title2": {
      "fontFamily": "Manrope",
      "fontWeight": 600,
      "fontSize": 19,
      "lineHeight": 24,
      "letterSpacing": 0
    },
    "title3": {
      "fontFamily": "Manrope",
      "fontWeight": 600,
      "fontSize": 16,
      "lineHeight": 22,
      "letterSpacing": 0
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
    "caption": {
      "fontFamily": "Inter",
      "fontWeight": 500,
      "fontSize": 12,
      "lineHeight": 16,
      "letterSpacing": 0.2
    },
    "overline": {
      "fontFamily": "Manrope",
      "fontWeight": 700,
      "fontSize": 11,
      "lineHeight": 14,
      "letterSpacing": 1.6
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
    "xxxl": 48
  },
  "radius": {
    "sm": 6,
    "md": 10,
    "lg": 16,
    "pill": 999
  },
  "size": {
    "touchTarget": 44,
    "tabBar": 64,
    "posterWidth": 128,
    "channelLogo": 44
  },
  "border": {
    "hairline": 1,
    "focus": 2
  },
  "motion": {
    "duration": {
      "fast": 120,
      "base": 220,
      "slow": 420,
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
  "opacity": {
    "disabled": 0.38,
    "pressed": 0.12
  }
} as const;

export type NexusTokens = typeof tokens;

/** CSS custom property name for a token path, e.g. cssVar('color.brand.champagne'). */
export const cssVar = (path: string): string =>
  `var(--nx-${path.split('.').join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()})`;
