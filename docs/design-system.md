# NEXUS Design System: implementation

This file covers the **technical implementation** of the NEXUS Design System. Brand direction, UX/UI specifications and design reviews belong to the design owner (ChatGPT, per the brief). Values marked *provisional* are engineering defaults awaiting that review. They are not design decisions.

## 1. Tokens

**Single source of truth:** `packages/design-tokens/tokens.json` (W3C Design Tokens–style `$value` / `$type`, with `{alias}` references).

```sh
npm run tokens   # regenerates packages/design-tokens/dist/*
```

| Output | Platform | Usage |
|---|---|---|
| `dist/tokens.css` | Web / prototype | `--nx-*` custom properties and `.nx-display`, `.nx-title1` … typography classes |
| `dist/tokens.ts` | React / TS | `import { tokens, cssVar } from '@nexus/design-tokens'` |
| `dist/NexusTokens.kt` | Android, Android TV, Google TV, Fire TV | `NexusColors`, `NexusSpacing`, `NexusRadius`, `NexusTypeScale` … (Jetpack Compose) |
| `dist/NexusTokens.swift` | iOS, iPadOS, tvOS | `Color.nexus*`, `NexusSpacing`, `NexusTypeScale` … (SwiftUI) |

Generated files are committed so native teams can consume them without Node. CI regenerates them and fails if `dist/` drifts (`packages/design-tokens/test/tokens.test.ts` and the workflow step).

### Brand palette (fixed by the brief; enforced by a test)

| Token | Hex | Role |
|---|---|---|
| `color.brand.obsidian` | `#090909` | Obsidian Black: app background |
| `color.brand.carbon` | `#141414` | Carbon: surfaces |
| `color.brand.champagne` | `#D6B56E` | Champagne Gold: primary accent, focus |
| `color.brand.antique` | `#927442` | Antique Gold: pressed / secondary accent |
| `color.brand.ivory` | `#F4F0E7` | Ivory: primary text |
| `color.brand.muted` | `#898989` | Muted Grey: secondary text |

**Typefaces:** Manrope (headings) and Inter (body). The web build self-hosts both via `@fontsource` (no third-party font requests at runtime). Native apps bundle the same families.

### Semantic and functional tokens

Components never reference brand hex values directly. They use semantic aliases (`semantic.background`, `semantic.textPrimary`, `semantic.accent` …), so a brand adjustment cascades everywhere.

*Provisional* values awaiting design review:
- `surfaceRaised` `#1C1C1C`
- `border` `#262626`
- `functional.live` `#C8503C`
- `functional.danger` `#E06C5A`
- `functional.success` `#7FA77A`

### Accessibility guardrails (tested)

`tokens.test.ts` checks the WCAG 2.x contrast ratio for every text/background pair in use:
- 4.5:1 for body text.
- 3:1 for UI components.

Changing a colour that breaks a pair fails CI. All motion respects `prefers-reduced-motion`.

## 2. Component library: `@nexus/ui`

React components shared by the mobile prototype and the future Web Player. A live gallery is at **`#/components`** in the prototype (linked from the bottom of Home).

| Component | Purpose |
|---|---|
| `Monogram`, `Wordmark` | Brand marks. **The monogram is a placeholder vector** following the "geometric golden N" direction; replace it with the official asset when delivered. |
| `Button`, `IconButton` | Primary (gold), secondary, ghost; loading/disabled; 44 px minimum touch target |
| `Icon` | 24 px stroke icon set (placeholder set pending an icon spec) |
| `Badge` | `live`, `gold` (Premium), `neutral`, `demo` (marks demo data and mockups) |
| `Spinner`, `Skeleton`, `ProgressBar` | Loading and progress |
| `StateView` | Shared loading / empty / error state with retry |
| `SearchField`, `Chip`, `ChipRow`, `SegmentedControl` | Inputs and filters |
| `Artwork`, `PosterCard`, `Hero`, `Rail`, `SectionHeader` | Content presentation. `Artwork` generates placeholder art, so the demo ships no third-party images. |
| `ChannelLogo`, `ChannelRow` | Live TV rows with now/next and favourite toggle |
| `TabBar`, `AppBar` | Navigation chrome |
| `Sheet`, `OptionList` | Modal bottom sheet (native `<dialog>`: focus-trapped, Esc closes); single-choice lists for player settings |

Conventions:
- Class names use the `nx-` prefix.
- All visual values come from `--nx-*` tokens.
- Interactive elements are real `button` / `a` elements with accessible names.
- State is exposed via `aria-pressed`, `aria-checked`, `aria-current` (which the tests query).

## 3. Platform adaptation (planned for native apps)

The tokens are shared. Interaction patterns follow each platform:

| Concern | Android / Google TV / Fire TV | iOS / iPadOS / tvOS | Web |
|---|---|---|---|
| Navigation | Material 3 Navigation Bar; TV: Compose for TV side nav with D-pad focus | `TabView`; tvOS: top tab bar with the focus engine | Bottom tab bar (mobile), side rail (desktop) |
| Sheets | `ModalBottomSheet` | `.sheet` with detents | `<dialog>` sheet |
| Focus (TV) | Gold `focusRing` plus a 1.05 scale on focused cards | tvOS parallax and focus, gold ring | `:focus-visible` gold outline |
| Touch target | 48 dp | 44 pt | 44 px |

## 4. Open design questions (for design review)

1. Official monogram vector and app-icon set (currently a placeholder).
2. Icon set specification.
3. Values for the provisional semantic/functional colours above.
4. Artwork treatment when sources provide none.
5. Motion spec for the splash (currently: a 1.1 s stroke-draw with a soft gold glow).
