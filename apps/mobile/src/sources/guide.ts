import { dropCopiedGuides, matchEpgChannels, parseXmltv, parseXmltvChannels, parseXmltvChunked, isXmltv, SourceError, type Programme, type XmltvChannel } from '@nexus/core';

export interface GuideJob {
  text: string;
  /** Channels to match against the guide (index-aligned with the result's `matched`). */
  wanted: { epgId?: string; name: string; aliases?: string[] }[];
  /** Guide channel ids whose programmes must be kept even if no channel matches them (manual mappings). */
  keepIds?: string[];
  from: number;
  to: number;
}

/** Guide channel as stored for the manual mapping screen. */
export interface GuideChannel { id: string; name: string }

export interface GuideResult {
  /** XMLTV channel id matched for each wanted channel, '' when the provider id is ambiguous (show no guide), or null. */
  matched: (string | null)[];
  programmes: Programme[];
  /** Channels declared by the guide (id + first display name), from the last parse. */
  guideChannels: GuideChannel[];
}

function prepare({ text, wanted, keepIds = [] }: GuideJob) {
  if (!isXmltv(text)) throw new SourceError('invalid', 'The guide is not an XMLTV file.', undefined, { reason: 'not-xmltv' });
  const declared = parseXmltvChannels(text);
  // Guides sometimes omit <channel> declarations: unmatched channels fall back to the raw tvg-id.
  // Ambiguous numbered families sharing one id come back as '' (no guide) — see matchEpgChannels.
  const matched = matchEpgChannels(declared, wanted, { fallbackToEpgId: true });
  const ids = new Set<string>(keepIds);
  matched.forEach((m) => { if (m) ids.add(m); });
  const guideChannels = toGuideChannels(declared);
  return { matched, ids, guideChannels, declared };
}

const toGuideChannels = (list: readonly XmltvChannel[]): GuideChannel[] => list.map((c) => ({ id: c.id, name: c.names[0] ?? c.id }));

/** Pure guide processing: match channels (id, normalised name, aliases) and keep only a time window of their programmes. */
export function runGuideJob(job: GuideJob): GuideResult {
  const { matched, ids, guideChannels, declared } = prepare(job);
  const programmes = parseXmltv(job.text, { from: job.from, to: job.to, channels: ids });
  return { matched: dropCopiedGuides(matched, job.wanted, programmes, declared, Date.now()), guideChannels, programmes };
}

/** Same as runGuideJob, but yields to the event loop while parsing (main-thread fallback: the UI keeps responding). */
export async function runGuideJobChunked(job: GuideJob, signal?: AbortSignal): Promise<GuideResult> {
  await new Promise((r) => setTimeout(r, 0));
  const { matched, ids, guideChannels, declared } = prepare(job);
  const programmes = await parseXmltvChunked(job.text, { from: job.from, to: job.to, channels: ids }, { signal });
  return { matched: dropCopiedGuides(matched, job.wanted, programmes, declared, Date.now()), guideChannels, programmes };
}

export type GuideParser = (job: GuideJob, signal?: AbortSignal) => Promise<GuideResult>;

type WorkerReply = { ok: true; result: GuideResult } | { ok: false; kind?: string; reason?: string; message: string };

/**
 * Parses on a Web Worker when available (keeps the UI responsive with 100 MB guides). Without
 * workers, or if the worker cannot start (old WebView, CSP), it falls back to a chunked parse on
 * the main thread that yields every 2 000 programmes.
 */
export const defaultGuideParser: GuideParser = (job, signal) => {
  if (typeof Worker === 'undefined') return runGuideJobChunked(job, signal);
  return new Promise<GuideResult>((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL('./guide.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return void runGuideJobChunked(job, signal).then(resolve, reject);
    }
    const onAbort = () => { w.terminate(); reject(new SourceError('cancelled', 'Cancelled.')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => { w.terminate(); signal?.removeEventListener('abort', onAbort); };
    w.onmessage = (e: MessageEvent<WorkerReply>) => {
      done();
      const d = e.data;
      if (d.ok) resolve(d.result);
      else reject(d.kind ? new SourceError(d.kind as never, d.message, undefined, d.reason ? { reason: d.reason as never } : {}) : new Error(d.message));
    };
    // The worker script failed to load or crashed: parse here instead of failing the guide.
    w.onerror = (e) => { e.preventDefault?.(); done(); void runGuideJobChunked(job, signal).then(resolve, reject); };
    w.postMessage(job);
  });
};
