/** A live channel, normalised from any source (M3U, Xtream Codes, demo). */
export interface Channel {
  /** Stable key used for favorites/recents/sync. */
  key: string;
  /** EPG id (tvg-id / epg_channel_id). */
  epgId: string;
  name: string;
  number?: number;
  logo?: string;
  group: string;
  url: string;
  /** Source-specific hints (e.g. #EXTVLCOPT user-agent). Not all platforms can apply them. */
  hints?: Record<string, string>;
  /** Raw #EXTINF attributes (tvg-country, tvg-language, catchup, ...). */
  attrs?: Record<string, string>;
  /** Owning source (set by normalizeChannels). */
  sourceId?: string;
  /** ISO 3166-1 alpha-2, detected or provided. */
  country?: string;
  /** Canonical category for cross-provider grouping. */
  category?: import('./organize').CanonicalCategory;
  /** Keys of duplicate copies of this channel (fallbacks), set by collapseDuplicates. */
  alternates?: string[];
}

export interface Programme {
  channelId: string;
  title: string;
  description?: string;
  category?: string;
  start: number; // epoch ms
  stop: number;  // epoch ms
}

export type MediaKind = 'movie' | 'series';

export interface Episode {
  id: string;
  season: number;
  episode: number;
  title: string;
  durationSec: number;
  url: string;
}

export interface MediaItem {
  id: string;
  kind: MediaKind;
  title: string;
  year: number;
  genres: string[];
  synopsis: string;
  rating?: string;
  durationSec?: number;
  /** Movie stream (series use episodes). */
  url?: string;
  episodes?: Episode[];
  credits?: string;
  /** Poster / cover image URL (provider artwork). */
  poster?: string;
  /** Owning source; absent for the fictional demo catalogue. */
  sourceId?: string;
}
