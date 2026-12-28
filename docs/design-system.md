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

**Typefaces (Module 0):** one clean sans for the whole UI, Inter (400/500/600/700), self-hosted via `@fontsource` (no third-party font requests at runtime). Manrope 800 is kept only for the PIPO wordmark (`font.family.brand`). Times, counts and clocks use tabular numerals (`.nx-tabular`).

### Semantic and functional tokens (Module 0, premium redesign)

Components never reference brand hex values directly. They use semantic aliases (`semantic.background`, `semantic.textPrimary`, `semantic.accent` …), so a brand adjustment cascades everywhere.

| Token | Value | Role |
|---|---|---|
| `semantic.background` | Obsidian `#090909` | App background |
| `semantic.surface` | Carbon `#141414` | Rails, pills, cards at rest |
| `semantic.surfaceRaised` | `#1C1C1C` | Sheets, popovers, fields |
| `semantic.surfaceHigh` | `#242424` | Highest elevation, pressed surfaces |
| `semantic.textSecondary` | `#A9A39A` | Metadata, inactive tabs |
| `semantic.textTertiary` | Muted `#898989` | Disabled, past items |
| `semantic.selected` / `textOnSelected` | Ivory / Obsidian | Selected tab, chip, segment: Ivory fill, dark text |
| `semantic.focusRing` | Ivory | Remote / keyboard focus |
| `functional.live` | `#E5484D` | The only red: LIVE badges and progress of what is on air now |

Primary actions use the Champagne gold gradient (`--nx-gold-gradient`); secondary actions are an Ivory 8% fill (no border).

**Scales:** radii `sm 8 · md 12 · lg 16 · xl 24 · pill`; spacing `2 · 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64`; shadows `sm · md · lg` (static, never animated on TV); motion `fast 120 · focus 160 · base 200 · slow 360 ms` with the standard easing; `scale.focus 1.04`, `scale.pressed 0.97`.

**States:** hover = Ivory 6% overlay; focus = Ivory ring (TV / landscape: 3px plus `scale(1.04)`, transform only; phones: a subtle 2px ring, no movement); pressed = `scale(.97)`; disabled = 38% opacity; loading = skeleton sheen or spinner; empty / error = `StateView` (icon in a soft disc, title, one line, the way out).

**Cards:** poster 2:3, landscape 16:9 and round (people, profiles: `PosterCard shape="round"`, `Avatar`). Progress is Champagne for watch progress and red (`ProgressBar tone="live"`) for a programme on air.

**Performance (TV):** no `backdrop-filter` on TV layouts (sheets, glass buttons and banners fall back to solid scrims); focus animates `transform` only.

The DEV-only sheet at `#/components` shows all of it on one page (colours, type scale, buttons and their states, header and tab bar, cards, badges, progress, states, icons).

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
| `TabBar`, `AppBar` | Navigation chrome (phone bottom bar: selected icon in an Ivory pill) |
| `PillNav` | Pill-shaped segmented navigation of the TV app header (text and icon-only items, `aria-current="page"`) |
| `Avatar` | Round profile initial; `ring` marks the active profile (Champagne) |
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
| Focus (TV) | Ivory `focusRing` (3px) plus a 1.04 scale on focused cards and controls | tvOS parallax and focus, Ivory ring | `:focus-visible` Ivory outline |
| Touch target | 48 dp | 44 pt | 44 px |

## 4. Open design questions (for design review)

1. Official monogram vector and app-icon set (currently a placeholder).
2. Icon set specification.
3. Values for the provisional semantic/functional colours above.
4. Artwork treatment when sources provide none.
5. Motion spec for the splash (currently: a 1.1 s stroke-draw with a soft gold glow).

## 5. App shell (Module 0)

`apps/mobile/src/layout/AppHeader.tsx`.

- **TV / landscape header:** PIPO monogram with the time and date (`12:14 · dom., 28 dez`, localized, updated on every minute boundary) · `PillNav` with For you (`/home`), Live (`/live`), Movies (`/cinema`), Series (`/series`) and the icon tabs Guide (`/guide`, the existing guide grid full screen) and Sports (`/sports`, an honest "coming soon") · search, Settings (gear) and the active profile's avatar (opens the profile / parental settings for now).
- **Remote:** the header is one focus row (`data-nav-zone="topbar"`): Left/Right across every control, Down into the screen, Up from a screen's first row or its category column lands on the current tab (`aria-current="page"`).
- **Search:** the header button opens the current screen's own search (Home: everything, Live: channels, Movies / Series: titles) through `layout/shellSearch.ts`; elsewhere a library-wide search. On TV that is the full-screen TV search with the in-app keyboard.
- **Phones:** a compact header (title, search, avatar) on the top-level screens and the bottom tab bar (For you, Live, Movies, Series, Settings).
