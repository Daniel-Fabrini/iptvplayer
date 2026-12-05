import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactRowsFor } from './LiveTv';

describe('Live TV compact rows', () => {
  it('is on for narrow touch phones, even in the Android app WebView reporting pointer:none', () => {
    expect(compactRowsFor(true, false, 5)).toBe(true);
    expect(compactRowsFor(true, true, 5)).toBe(true);
  });
  it('stays off on TV (pointer:none, no touch) and on wide screens', () => {
    expect(compactRowsFor(true, true, 0)).toBe(false);
    expect(compactRowsFor(false, true, 0)).toBe(false);
    expect(compactRowsFor(false, false, 5)).toBe(false);
  });
  it('header actions and the row-actions sheet do not share a class (header icons stay in one row)', () => {
    const src = readFileSync(resolve(__dirname, 'LiveTv.tsx'), 'utf8');
    const css = readFileSync(resolve(__dirname, '../app.css'), 'utf8');
    expect(src).toContain('className="row live-actions"');
    expect(src).toContain('className="live-row-actions"');
    expect(css).not.toMatch(/\.live-actions\s*\{[^}]*display:\s*grid/);
  });
});
