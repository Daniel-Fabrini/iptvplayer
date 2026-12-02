import type { Channel, MediaItem, Programme } from '@nexus/core';

/**
 * DEMONSTRATION DATA
 * - Channel names, programme titles, films and series are FICTIONAL.
 * - Playback uses publicly published test streams intended for player testing.
 * - No third-party artwork is bundled; artwork is generated (see @nexus/ui Artwork).
 * Real content only ever comes from sources the user adds and is authorised to use.
 */

export interface DemoStream {
  url: string;
  live: boolean;
  credit: string;
}

export const STREAMS = {
  unifiedLive: {
    url: 'https://demo.unified-streaming.com/k8s/live/stable/live.isml/.m3u8',
    live: true,
    credit: 'Unified Streaming public live demo stream',
  },
  unifiedLive2: {
    url: 'https://demo.unified-streaming.com/k8s/live/stable/scte35.isml/.m3u8',
    live: true,
    credit: 'Unified Streaming public live demo stream (SCTE-35)',
  },
  /** Deliberately unreachable (.invalid TLD never resolves): demonstrates reconnect + error states. */
  offline: {
    url: 'https://offline.nexus-demo.invalid/live/channel.m3u8',
    live: true,
    credit: 'Intentionally offline test channel (demonstrates playback recovery)',
  },
  angelOne: {
    url: 'https://storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8',
    live: false,
    credit: 'Shaka Player demo asset "Angel One" (multi-language audio & subtitles)',
  },
  bipbop: {
    url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
    live: false,
    credit: 'Apple HLS advanced example stream (bipbop)',
  },
  bigBuckBunny: {
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    live: false,
    credit: 'Big Buck Bunny © Blender Foundation, CC BY 3.0 — Mux test stream',
  },
  tearsOfSteel: {
    url: 'https://test-streams.mux.dev/tos_ismc/main.m3u8',
    live: false,
    credit: 'Tears of Steel © Blender Foundation, CC BY 3.0 — Mux test stream (subtitles)',
  },
  darkTruths: {
    url: 'https://storage.googleapis.com/shaka-demo-assets/bbb-dark-truths-hls/hls.m3u8',
    live: false,
    credit: 'Shaka Player demo asset based on Big Buck Bunny © Blender Foundation, CC BY 3.0',
  },
  tearsUnified: {
    url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
    live: false,
    credit: 'Tears of Steel © Blender Foundation, CC BY 3.0 — Unified Streaming demo',
  },
} as const satisfies Record<string, DemoStream>;

export const STREAM_BY_URL: Record<string, DemoStream> = Object.fromEntries(Object.values(STREAMS).map((s) => [s.url, s]));

const ch = (number: number, name: string, group: string, stream: DemoStream): Channel => ({
  key: `demo:${name.toLowerCase().replace(/\W+/g, '-')}`,
  epgId: `${name.toLowerCase().replace(/\W+/g, '.')}.demo`,
  number, name, group, url: stream.url,
});

export const DEMO_CHANNELS: Channel[] = [
  ch(1, 'Aurora News', 'News', STREAMS.unifiedLive),
  ch(2, 'Meridian 24', 'News', STREAMS.unifiedLive2),
  ch(3, 'Atlas Sports', 'Sports', STREAMS.unifiedLive2),
  ch(4, 'Atlas Sports Extra', 'Sports', STREAMS.unifiedLive),
  ch(5, 'Lumen Cinema', 'Cinema', STREAMS.tearsOfSteel),
  ch(6, 'Noir Classics', 'Cinema', STREAMS.darkTruths),
  ch(7, 'Vesper Documentary', 'Documentary', STREAMS.angelOne),
  ch(8, 'Northbound Nature', 'Documentary', STREAMS.bigBuckBunny),
  ch(9, 'Solstice Kids', 'Kids', STREAMS.bigBuckBunny),
  ch(10, 'Halcyon Music', 'Music', STREAMS.bipbop),
  ch(11, 'Cadence Jazz', 'Music', STREAMS.tearsUnified),
  ch(12, 'Orbit Science', 'Documentary', STREAMS.angelOne),
  ch(13, 'Verve Lifestyle', 'Lifestyle', STREAMS.tearsUnified),
  ch(14, 'Atelier Design', 'Lifestyle', STREAMS.darkTruths),
  ch(99, 'Signal Test (offline)', 'Diagnostics', STREAMS.offline),
];

const SHOWS: Record<string, string[]> = {
  News: ['World Briefing', 'Markets at Noon', 'The Evening Ledger', 'Global Desk', 'Night Edition', 'Morning Signal'],
  Sports: ['Matchday Live', 'Grand Tour Highlights', 'Courtside', 'The Paddock', 'Final Whistle', 'Training Ground'],
  Cinema: ['The Gilded Hour', 'Harbour Lights', 'A Quiet Frontier', 'Obsidian Coast', 'Late Show Classics'],
  Documentary: ['Deep Currents', 'The Silk Atlas', 'Frontiers of Light', 'Northern Wild', 'Inside the Observatory'],
  Kids: ['Paper Comets', 'The Lantern Club', 'Tiny Explorers', 'Moonlight Stories'],
  Music: ['Velvet Sessions', 'Midnight Standards', 'Concert Hall', 'Studio Sessions', 'Encore'],
  Diagnostics: ['Reconnect test'],
  Lifestyle: ['Maison', 'The Tasting Room', 'Grand Hotels', 'Coastlines', 'Made by Hand'],
};

/** Deterministic EPG for the demo channels: back-to-back 30/45/60/90-minute slots around `now`. */
export function generateDemoEpg(now: number = Date.now()): Programme[] {
  const out: Programme[] = [];
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  const lengths = [30, 60, 45, 90, 60, 30];
  for (const c of DEMO_CHANNELS) {
    const titles = SHOWS[c.group] ?? ['Programme'];
    let t = dayStart.getTime() - 3 * 3600_000;
    let i = c.number ?? 0;
    const end = dayStart.getTime() + 27 * 3600_000;
    while (t < end) {
      const len = lengths[i % lengths.length]! * 60_000;
      out.push({
        channelId: c.epgId, title: titles[i % titles.length]!, category: c.group, start: t, stop: t + len,
        description: `Demonstration listing on ${c.name}.`,
      });
      t += len; i++;
    }
  }
  return out;
}

const m = (
  id: string, title: string, year: number, genres: string[], durationMin: number, rating: string, stream: DemoStream, synopsis: string,
): MediaItem => ({ id, kind: 'movie', title, year, genres, durationSec: durationMin * 60, rating, url: stream.url, synopsis, credits: stream.credit });

export const DEMO_MOVIES: MediaItem[] = [
  m('mv-gilded-hour', 'The Gilded Hour', 2025, ['Drama', 'Thriller'], 118, '12', STREAMS.tearsOfSteel,
    'A watchmaker in 1930s Geneva is drawn into a conspiracy when a commission arrives with an impossible deadline.'),
  m('mv-obsidian-coast', 'Obsidian Coast', 2024, ['Thriller'], 104, '16', STREAMS.angelOne,
    'On a volcanic island cut off by a storm, a harbour pilot must decide who to trust before the tide turns.'),
  m('mv-northern-meridian', 'Northern Meridian', 2023, ['Adventure', 'Drama'], 126, '12', STREAMS.tearsUnified,
    'Two cartographers race to map the last uncharted fjord before the ice closes the passage.'),
  m('mv-silent-carbon', 'Silent Carbon', 2025, ['Sci-Fi'], 97, '12', STREAMS.tearsOfSteel,
    'In a near-future research station, an engineer discovers the reactor has been listening.'),
  m('mv-velvet-standard', 'Velvet Standard', 2022, ['Romance', 'Drama'], 109, '7', STREAMS.bipbop,
    'A jazz pianist and a hotel night manager trade secrets across one long Lisbon winter.'),
  m('mv-paper-comets', 'Paper Comets', 2024, ['Animation', 'Family'], 88, 'All', STREAMS.bigBuckBunny,
    'A gentle giant of the meadow takes on three troublemakers who picked the wrong neighbour.'),
  m('mv-the-cartographer', 'The Cartographer', 2021, ['Drama'], 131, '12', STREAMS.darkTruths,
    'An ageing mapmaker revisits every place she ever drew, one last time.'),
  m('mv-ivory-protocol', 'Ivory Protocol', 2025, ['Thriller', 'Sci-Fi'], 112, '16', STREAMS.tearsUnified,
    'A negotiator brokers a ceasefire between two AIs who share one city.'),
  m('mv-antique-light', 'Antique Light', 2023, ['Documentary'], 84, 'All', STREAMS.angelOne,
    'Inside the workshops restoring Europe\'s oldest lighthouse lenses.'),
  m('mv-harbour-lights', 'Harbour Lights', 2020, ['Crime', 'Drama'], 101, '16', STREAMS.darkTruths,
    'A customs officer in a port city follows a shipment that officially does not exist.'),
];

const series = (id: string, title: string, year: number, genres: string[], rating: string, synopsis: string, seasons: number, perSeason: number, streams: DemoStream[]): MediaItem => ({
  id, kind: 'series', title, year, genres, rating, synopsis,
  credits: [...new Set(streams.map((s) => s.credit))].join(' · '),
  episodes: Array.from({ length: seasons * perSeason }, (_, i) => {
    const season = Math.floor(i / perSeason) + 1, episode = (i % perSeason) + 1;
    return {
      id: `${id}-s${season}e${episode}`, season, episode,
      title: `Chapter ${episode + (season - 1) * perSeason}`,
      durationSec: (42 + ((i * 7) % 15)) * 60, url: streams[i % streams.length]!.url,
    };
  }),
});

export const DEMO_SERIES: MediaItem[] = [
  series('sr-meridian-house', 'Meridian House', 2024, ['Drama'], '12', 'Three generations, one grand hotel and the secrets kept in its ledgers.', 2, 6, [STREAMS.tearsOfSteel, STREAMS.angelOne]),
  series('sr-carbon-files', 'The Carbon Files', 2025, ['Crime', 'Thriller'], '16', 'A forensic accountant unpicks a fraud hidden inside a luxury brand.', 1, 8, [STREAMS.tearsUnified, STREAMS.darkTruths]),
  series('sr-deep-currents', 'Deep Currents', 2023, ['Documentary'], 'All', 'The ocean\'s great migrations, filmed over four years.', 1, 5, [STREAMS.angelOne, STREAMS.bigBuckBunny]),
  series('sr-lantern-club', 'The Lantern Club', 2024, ['Animation', 'Family'], 'All', 'Four friends solve small mysteries in a town where the lights have opinions.', 2, 4, [STREAMS.bigBuckBunny]),
];

export const DEMO_MEDIA: MediaItem[] = [...DEMO_MOVIES, ...DEMO_SERIES];
