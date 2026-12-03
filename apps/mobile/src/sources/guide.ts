import { createEpgMatcher, parseXmltv, parseXmltvChannels, isXmltv, SourceError, type Programme } from '@nexus/core';

export interface GuideJob {
  text: string;
  /** Channels to match against the guide (index-aligned with the result's `matched`). */
  wanted: { epgId?: string; name: string }[];
  from: number;
  to: number;
}

export interface GuideResult {
  /** XMLTV channel id matched for each wanted channel, or null. */
  matched: (string | null)[];
  programmes: Programme[];
}

/** Pure guide processing: match channels (id, then normalised name) and keep only a time window of their programmes. */
export function runGuideJob({ text, wanted, from, to }: GuideJob): GuideResult {
  if (!isXmltv(text)) throw new SourceError('invalid', 'The guide is not an XMLTV file.');
  const match = createEpgMatcher(parseXmltvChannels(text));
  const matched = wanted.map((w) => match(w) ?? null);
  // Guides sometimes omit <channel> declarations: fall back to the raw tvg-id.
  const ids = new Set<string>();
  matched.forEach((m, i) => { const id = m ?? wanted[i]!.epgId; if (id) ids.add(id); });
  wanted.forEach((w, i) => { if (!matched[i] && w.epgId) matched[i] = w.epgId; });
  return { matched, programmes: parseXmltv(text, { from, to, channels: ids }) };
}

export type GuideParser = (job: GuideJob) => Promise<GuideResult>;

/** Parses on a Web Worker when available (keeps the UI responsive with 100 MB guides), else inline. */
export const defaultGuideParser: GuideParser = (job) => {
  if (typeof Worker === 'undefined') return Promise.resolve().then(() => runGuideJob(job));
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./guide.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ ok: true; result: GuideResult } | { ok: false; kind?: string; message: string }>) => {
      w.terminate();
      const d = e.data;
      if (d.ok) resolve(d.result);
      else reject(d.kind ? new SourceError(d.kind as never, d.message) : new Error(d.message));
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'Guide worker failed.')); };
    w.postMessage(job);
  });
};
