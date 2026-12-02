/**
 * Playback recovery policy shared by all player engines.
 * Engines map their native errors onto PlaybackErrorKind and ask the policy what to do.
 */
export type PlaybackErrorKind = 'network' | 'media' | 'unsupported' | 'forbidden' | 'not-found' | 'unknown';

export type RecoveryAction =
  | { type: 'retry'; delayMs: number; attempt: number }
  | { type: 'recover-media' }
  | { type: 'give-up'; reason: PlaybackErrorKind };

export interface RecoveryOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** 0..1 — fraction of the delay randomised to avoid thundering herds against one origin. */
  jitter: number;
  random?: () => number;
}

export const DEFAULT_RECOVERY: RecoveryOptions = { maxRetries: 4, baseDelayMs: 1000, maxDelayMs: 15_000, jitter: 0.2 };

export class RecoveryPolicy {
  private retries = 0;
  private mediaRecoveries = 0;
  private readonly opts: RecoveryOptions;

  constructor(opts: Partial<RecoveryOptions> = {}) {
    this.opts = { ...DEFAULT_RECOVERY, ...opts };
  }

  /** Call when playback is healthy again (e.g. 'playing' for a few seconds). */
  reset(): void {
    this.retries = 0;
    this.mediaRecoveries = 0;
  }

  get attempts(): number {
    return this.retries;
  }

  next(kind: PlaybackErrorKind): RecoveryAction {
    switch (kind) {
      case 'unsupported':
      case 'forbidden':
      case 'not-found':
        return { type: 'give-up', reason: kind };
      case 'media':
        // First try an in-place decoder recovery, then fall through to a full reload.
        if (this.mediaRecoveries < 1) { this.mediaRecoveries++; return { type: 'recover-media' }; }
        return this.retry(kind);
      default:
        return this.retry(kind);
    }
  }

  private retry(kind: PlaybackErrorKind): RecoveryAction {
    if (this.retries >= this.opts.maxRetries) return { type: 'give-up', reason: kind };
    const attempt = ++this.retries;
    const exp = Math.min(this.opts.maxDelayMs, this.opts.baseDelayMs * 2 ** (attempt - 1));
    const rnd = (this.opts.random ?? Math.random)();
    const delayMs = Math.round(exp * (1 - this.opts.jitter + 2 * this.opts.jitter * rnd));
    return { type: 'retry', delayMs, attempt };
  }
}

/** Maps an HTTP status from a manifest/segment request onto an error kind. */
export function classifyHttpStatus(status: number | undefined): PlaybackErrorKind {
  if (!status) return 'network';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'not-found';
  return 'network';
}
