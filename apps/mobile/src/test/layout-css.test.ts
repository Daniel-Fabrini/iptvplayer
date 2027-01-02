import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * jsdom does not apply media queries, so wide-screen (TV / landscape) CSS is guarded statically:
 * app bars carry back buttons, screen actions (Live TV filters and source picker) and the
 * demo-data badge, so no stylesheet may hide them.
 */
const css = ['app.css', 'screens/Settings.css', 'screens/vod.css', 'screens/live/live.css', 'screens/player-settings.css', 'player/player.css', '../../../packages/ui/src/styles.css']
  .map((f) => readFileSync(join(__dirname, '..', f), 'utf8')).join('\n');

function rulesFor(selector: RegExp): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1]!.trim();
    if (sel.split(',').some((s) => selector.test(s.trim()))) out.push(m[2]!);
  }
  return out;
}

describe('wide-screen layout guard', () => {
  it('never hides app bars, the Home bar or the demo badge', () => {
    for (const sel of [/^\.nx-appbar$/, /^\.home-top$/, /^\.nx-demo-badge$/, /^\.demo-badge$/]) {
      for (const body of rulesFor(sel)) expect(body, `${sel} must stay visible`).not.toMatch(/display\s*:\s*none/);
    }
  });

  it('the sticky screen header cannot grow wider than the screen (horizontal chip rows inside wrappers)', () => {
    const body = rulesFor(/^\.sticky-top$/).join(';');
    expect(body).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });

  it('the compact TV toolbar keeps screen titles for screen readers (visually hidden, never display:none)', () => {
    for (const body of rulesFor(/\.nx-appbar__title$/)) expect(body).not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden/);
  });

  it('category rail dividers never shrink away when the rail scrolls (Cinema with many genres)', () => {
    for (const cls of ['live-category-rail__divider', 'vod-category-rail__divider']) {
      const body = rulesFor(new RegExp(`\\.${cls}$`)).join(';');
      expect(body, cls).toMatch(/flex\s*:\s*none|flex-shrink\s*:\s*0/);
    }
  });

  it('every custom focus style on TV controls keeps a visible indicator', () => {
    for (const cls of ['nx-pillnav__item', 'app-header__action', 'nx-btn', 'nx-icon-btn', 'live-category-rail__item', 'vod-category-rail__item', 'settings-link']) {
      const focus = rulesFor(new RegExp(`\\.${cls}:focus-visible$`));
      expect(focus.length, cls).toBeGreaterThan(0);
      expect(focus.some((b) => /box-shadow|outline\s*:\s*(?!none)\S/.test(b)), `${cls} needs a ring`).toBe(true);
    }
  });
});
