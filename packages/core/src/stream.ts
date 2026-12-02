export type StreamKind = 'hls' | 'dash' | 'mpegts' | 'flv' | 'progressive' | 'unknown';

/** Best-effort container/protocol detection from a URL. Native apps should also inspect Content-Type. */
export function detectStreamKind(url: string): StreamKind {
  const path = url.split(/[?#]/)[0]!.toLowerCase();
  if (path.endsWith('.m3u8') || /[?&](output|type)=(m3u8|hls)\b/i.test(url)) return 'hls';
  if (path.endsWith('.mpd')) return 'dash';
  if (path.endsWith('.ts') || /[?&]output=ts\b/i.test(url)) return 'mpegts';
  if (path.endsWith('.flv')) return 'flv';
  if (/\.(mp4|m4v|webm|mkv|mov|mp3|aac|m4a|ogg)$/.test(path)) return 'progressive';
  return 'unknown';
}
