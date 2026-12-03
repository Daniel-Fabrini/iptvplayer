/// <reference lib="webworker" />
import { SourceError } from '@nexus/core';
import { runGuideJob, type GuideJob } from './guide';

self.onmessage = (e: MessageEvent<GuideJob>) => {
  try {
    self.postMessage({ ok: true, result: runGuideJob(e.data) });
  } catch (err) {
    self.postMessage({
      ok: false,
      kind: err instanceof SourceError ? err.kind : undefined,
      reason: err instanceof SourceError ? err.reason : undefined,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
