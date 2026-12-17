import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '@nexus/core';
import { SourceManager } from './SourceManager';
import { runGuideJob } from './guide';

/** Auditoria TV 3, #5A/B: opening a series costs one get_series_info and no reload of channels / guide. */
const fx = (name: string) => readFileSync(join(__dirname, '../../../../packages/core/fixtures', name));
const api = 'http://provider.test/player_api.php?username=u&password=hunter2';

function provider(seriesInfo: () => Promise<string>) {
  const calls: string[] = [];
  const routes: Record<string, () => Promise<string | Uint8Array>> = {
    [`${api}&action=get_live_categories`]: async () => fx('xtream-live-categories.json'),
    [`${api}&action=get_live_streams`]: async () => fx('xtream-live-streams.json'),
    [`${api}&action=get_vod_categories`]: async () => '[]',
    [`${api}&action=get_vod_streams`]: async () => '[]',
    [`${api}&action=get_series_categories`]: async () => '[]',
    [`${api}&action=get_series_info`]: seriesInfo,
    [`${api}&action=get_series`]: async () => JSON.stringify([{ series_id: 77, name: 'Hidden Show' }, { series_id: 78, name: 'Other Show' }]),
    [api]: async () => fx('xtream-user.json'),
  };
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new TypeError('Failed to fetch');
    return new Response((await hit[1]()) as BodyInit);
  };
  return { fetch, calls, infoCalls: () => calls.filter((c) => c.includes('get_series_info')).length };
}

const info = JSON.stringify({
  info: { plot: 'A show.', director: 'Someone' },
  episodes: { '1': [{ id: 9001, episode_num: 1, title: 'Pilot', container_extension: 'mp4' }], '2': [{ id: 9002, episode_num: 1, title: 'Return' }] },
});

async function setup(seriesInfo: () => Promise<string> = async () => info) {
  const p = provider(seriesInfo);
  const m = new SourceManager({ fetch: p.fetch, parseGuide: async (j) => runGuideJob(j) });
  const s = await m.add({ type: 'xtream', name: 'X', server: 'provider.test', username: 'u', password: 'hunter2', declaredAuthorized: true });
  await m.sync(s.id);
  return { m, p, id: s.id };
}

describe('series details and episodes', () => {
  it('details and episodes of a panel share ONE get_series_info, even when asked at the same time', async () => {
    const { m, p, id } = await setup();
    const [details, episodes] = await Promise.all([m.mediaDetails(id, 'xtseries:77'), m.loadEpisodes(id, 'xtseries:77')]);
    expect(details.synopsis).toBe('A show.');
    expect(episodes.map((e) => e.title)).toEqual(['Pilot', 'Return']);
    expect(p.infoCalls()).toBe(1);
    await m.loadEpisodes(id, 'xtseries:77'); // opening it again: cached
    await m.mediaDetails(id, 'xtseries:77');
    expect(p.infoCalls()).toBe(1);
  });

  it('episodes arriving notify only the catalogue listeners (channels and guide are not reloaded)', async () => {
    const { m, id } = await setup();
    const all = vi.fn();
    const media = vi.fn();
    m.subscribe(all);
    m.subscribeMedia(media);
    await m.loadEpisodes(id, 'xtseries:77');
    expect(media).toHaveBeenCalledTimes(1);
    expect(all).not.toHaveBeenCalled();
    expect((await m.media(id)).find((x) => x.id === 'xtseries:77')!.episodes).toHaveLength(2);
  });

  it('episodes are saved sealed and survive a restart; another series is untouched', async () => {
    const { m, p, id } = await setup();
    await m.loadEpisodes(id, 'xtseries:77');
    await new Promise((r) => setTimeout(r, 30)); // background save
    const again = new SourceManager({ fetch: p.fetch });
    const media = await again.media(id);
    expect(media.find((x) => x.id === 'xtseries:77')!.episodes!.map((e) => e.id)).toEqual(['xtep:9001', 'xtep:9002']);
    expect(media.find((x) => x.id === 'xtseries:78')!.episodes).toBeUndefined();
    expect(p.infoCalls()).toBe(1);
  });

  it('a failure is not cached: the next attempt asks the provider again', async () => {
    let fail = true;
    const { m, p, id } = await setup(async () => { if (fail) throw new TypeError('Failed to fetch'); return info; });
    await expect(m.loadEpisodes(id, 'xtseries:77')).rejects.toThrow();
    fail = false;
    expect(await m.loadEpisodes(id, 'xtseries:77')).toHaveLength(2);
    expect(p.infoCalls()).toBe(2);
  });

  it('a series with no episodes resolves empty (truly empty, not an error)', async () => {
    const { m, id } = await setup(async () => JSON.stringify({ info: {}, episodes: {} }));
    expect(await m.loadEpisodes(id, 'xtseries:77')).toEqual([]);
  });

  it('an empty series description re-checks the account: an expired account rejects instead of "no episodes"', async () => {
    const { m, p, id } = await setup(async () => JSON.stringify({ info: { plot: 'A show.' }, episodes: [] }));
    const expired = JSON.stringify({ user_info: { username: 'u', auth: 1, status: 'Active', exp_date: '1000000000' }, server_info: {} });
    const origFetch = p.fetch;
    (m as unknown as { f: typeof origFetch }).f = async (url, o) => (url === api ? new Response(expired) : origFetch(url, o));
    await expect(m.loadEpisodes(id, 'xtseries:77')).rejects.toMatchObject({ code: 'expired' });
  });

  it('an empty series description with an active account is a real empty list', async () => {
    const { m, id } = await setup(async () => JSON.stringify({ info: { plot: 'A show.' }, episodes: [] }));
    await expect(m.loadEpisodes(id, 'xtseries:77')).resolves.toEqual([]);
  });
});
