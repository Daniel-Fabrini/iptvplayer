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
  /**
   * Catch-up (replay) support declared by the provider. Absent means NO catch-up, even when the
   * channel has a guide. Xtream: from `tv_archive`/`tv_archive_duration`. M3U: read lazily from
   * `attrs` by `catchupInfo()` (see catchup.ts).
   */
  catchup?: CatchupInfo;
}

/**
 * How a provider exposes past programmes.
 * - `xtream`: Xtream Codes timeshift API (`/timeshift/...` or `streaming/timeshift.php`).
 * - `default`: `source` is a full URL template with placeholders.
 * - `append`: `source` (placeholders) is appended to the channel URL.
 * - `shift`: `utc`/`lutc` query parameters appended to the channel URL (SIPTV convention).
 * - `flussonic`: Flussonic archive paths (`archive-{start}-{duration}.m3u8`, `index-…`, `timeshift_abs-…`).
 * - `xc`: Xtream timeshift format derived from an Xtream-style channel URL in an M3U playlist.
 */
export type CatchupType = 'xtream' | 'default' | 'append' | 'shift' | 'flussonic' | 'xc';

export interface CatchupInfo {
  type: CatchupType;
  /** How far back the archive goes, in days. */
  days: number;
  /** URL template (catchup-source) for `default` / `append`. */
  source?: string;
  /** Provider time zone (IANA) for templates that need local times (Xtream). UTC when absent. */
  tz?: string;
}

export interface Programme {
  channelId: string;
  title: string;
  description?: string;
  category?: string;
  /** XMLTV <sub-title> (episode title). */
  subtitle?: string;
  /** Episode label, e.g. "S2 E5" (from episode-num onscreen / xmltv_ns). */
  episode?: string;
  start: number; // epoch ms
  stop: number;  // epoch ms
  /**
   * XMLTV `<icon src>` / `<live/>` / `<previously-shown>`: kept only for sports-like programmes (a sports category or
   * an event-like title, see `keepsProgrammeExtras`), so a guide that sends an image with every listing does not grow
   * the stored guide. The Sports hub (Module 6) shows the image and tells a live broadcast from a replay with them.
   */
  icon?: string;
  live?: boolean;
  rerun?: boolean;
}

export type MediaKind = 'movie' | 'series';

export interface Episode {
  id: string;
  season: number;
  episode: number;
  title: string;
  durationSec: number;
  url: string;
  /** Episode plot, when the provider sends one. */
  synopsis?: string;
  /** Still / thumbnail image URL, when the provider sends one. */
  thumbnail?: string;
}

/**
 * Extra details of a movie or series fetched on demand (Xtream get_vod_info / get_series_info).
 * Every field is optional: only what the provider actually sent is filled in.
 */
export interface MediaDetails {
  synopsis?: string;
  originalTitle?: string;
  genres?: string[];
  year?: number;
  releaseDate?: string;
  rating?: string;
  durationSec?: number;
  cast?: string;
  director?: string;
  poster?: string;
  backdrop?: string;
  /** e.g. "1080p · H.264" from the stream's video info. */
  quality?: string;
  /** YouTube video id of the trailer (normalised from a bare id, watch / youtu.be / embed URL). */
  trailer?: string;
  /** Every backdrop image the provider sent (deduplicated); `backdrop` stays the first one. */
  backdrops?: string[];
  /** Age certificate as the provider wrote it ("16+", "PG-13", "M/12"). */
  certification?: string;
  /** The Movie Database id, when the panel sends it. */
  tmdbId?: string;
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
  /** The Movie Database id, when the provider's list carries one (Xtream `tmdb` / `tmdb_id`). */
  tmdbId?: string;
  /**
   * The language versions of one title ("Filme (Dublado)", "Filme (Legendado)"…), set only on the single item that
   * stands for them in a catalogue view (langVersions.ts `collapseLanguageVersions`). Never stored.
   */
  versions?: MediaVersion[];
  /** Identity of the title across its versions (kind, normalised title, year or TMDB id), set with `versions`. */
  versionKey?: string;
}

/**
 * Language version of a film or series as the provider labels it: dubbed, subtitled, dual audio, original audio, a
 * national (Brazilian / Portuguese) production, or not said.
 */
export type LanguageVersion = 'dub' | 'sub' | 'dual' | 'original' | 'national' | 'unknown';

/** One version of a title: the provider's own catalogue item and what its title / category says about it. */
export interface MediaVersion {
  item: MediaItem;
  lang: LanguageVersion;
  /** Language of a dub when the word says it ("Dublado" / "Dobrado" / "[PT-BR]": pt; "Doblado": es). */
  dubLang?: 'pt' | 'es';
  /** Quality claimed by the title ("4K", "FHD", "HD", "SD"): never a language version of its own. */
  quality?: string;
}
