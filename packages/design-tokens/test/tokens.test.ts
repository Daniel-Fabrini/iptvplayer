import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error — plain ESM build script without type declarations
import { outputs } from '../scripts/build.mjs';
import { tokens } from '../dist/tokens';

const dist = join(__dirname, '..', 'dist');

describe('design tokens', () => {
  it('generated files in dist/ are up to date with tokens.json', () => {
    for (const [name, content] of Object.entries(outputs as Record<string, string>)) {
      expect(readFileSync(join(dist, name), 'utf8'), `dist/${name} is stale — run npm run tokens`).toBe(content);
    }
  });

  it('keeps the brand palette exactly as specified in the NEXUS brief', () => {
    expect(tokens.color.brand).toEqual({
      obsidian: '#090909',
      carbon: '#141414',
      champagne: '#D6B56E',
      antique: '#927442',
      ivory: '#F4F0E7',
      muted: '#898989',
    });
    expect(tokens.font.family).toEqual({ heading: 'Manrope', body: 'Inter' });
  });

  // WCAG 2.x contrast: 4.5:1 for body text, 3:1 for large text / UI components.
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (l1 + 0.05) / (l2 + 0.05);
  };
  const s = tokens.color.semantic;

  it.each([
    ['textPrimary on background', s.textPrimary, s.background, 4.5],
    ['textPrimary on surfaceRaised', s.textPrimary, s.surfaceRaised, 4.5],
    ['textSecondary on background', s.textSecondary, s.background, 4.5],
    ['textSecondary on surface', s.textSecondary, s.surface, 4.5],
    ['accent on background', s.accent, s.background, 4.5],
    ['textOnAccent on accent', s.textOnAccent, s.accent, 4.5],
    ['accentPressed (UI) on background', s.accentPressed, s.background, 3],
  ])('%s meets WCAG contrast', (_label, fg, bg, min) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min);
  });
});
