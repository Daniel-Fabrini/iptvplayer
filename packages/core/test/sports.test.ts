import { describe, expect, it } from 'vitest';
import { DemoSportsProvider, groupByStatus, whereToWatch, type Channel } from '../src';

describe('sports', () => {
  const now = Date.UTC(2026, 11, 3, 18);
  const provider = new DemoSportsProvider(() => now);
  it('demo provider is flagged as demo everywhere', async () => {
    const m = await provider.matches({ from: now - 86_400_000, to: now + 86_400_000 });
    expect(provider.demo).toBe(true);
    expect(provider.attribution).toMatch(/Demo/);
    expect(m.length).toBeGreaterThan(0);
    expect(m.every((x) => x.demo)).toBe(true);
    const g = groupByStatus(m);
    expect(g.live).toHaveLength(1);
    expect(g.finished).toHaveLength(1);
  });
  it('links broadcasters to the user’s own channels only', async () => {
    const [live] = await provider.matches({ from: now - 3_600_000, to: now });
    const channels: Channel[] = [
      { key: 'a', name: 'DEMO SPORTS 1 HD', epgId: '', group: 'x', url: 'https://x/a' },
      { key: 'b', name: 'Other', epgId: '', group: 'x', url: 'https://x/b' },
    ];
    expect(whereToWatch(live!, channels).map((c) => c.key)).toEqual(['a']);
  });
});
