import { classifyHttpStatus, RecoveryPolicy } from '../src';

describe('RecoveryPolicy', () => {
  it('retries network errors with capped exponential backoff, then gives up', () => {
    const p = new RecoveryPolicy({ maxRetries: 5, baseDelayMs: 1000, maxDelayMs: 5000, jitter: 0, random: () => 0.5 });
    const delays = Array.from({ length: 5 }, () => p.next('network')).map((a) => (a.type === 'retry' ? a.delayMs : -1));
    expect(delays).toEqual([1000, 2000, 4000, 5000, 5000]);
    expect(p.next('network')).toEqual({ type: 'give-up', reason: 'network' });
  });

  it('applies jitter within bounds', () => {
    const lo = new RecoveryPolicy({ jitter: 0.2, random: () => 0 }).next('network');
    const hi = new RecoveryPolicy({ jitter: 0.2, random: () => 1 }).next('network');
    expect(lo).toMatchObject({ delayMs: 800 });
    expect(hi).toMatchObject({ delayMs: 1200 });
  });

  it('tries an in-place media recovery once before reloading', () => {
    const p = new RecoveryPolicy({ jitter: 0 });
    expect(p.next('media')).toEqual({ type: 'recover-media' });
    expect(p.next('media')).toMatchObject({ type: 'retry', attempt: 1 });
  });

  it('never retries permanent failures', () => {
    const p = new RecoveryPolicy();
    for (const kind of ['unsupported', 'forbidden', 'not-found'] as const) {
      expect(p.next(kind)).toEqual({ type: 'give-up', reason: kind });
    }
  });

  it('reset() restores the retry budget', () => {
    const p = new RecoveryPolicy({ maxRetries: 1, jitter: 0 });
    p.next('network');
    expect(p.next('network').type).toBe('give-up');
    p.reset();
    expect(p.next('network').type).toBe('retry');
  });

  it('classifies HTTP statuses', () => {
    expect(classifyHttpStatus(403)).toBe('forbidden');
    expect(classifyHttpStatus(404)).toBe('not-found');
    expect(classifyHttpStatus(503)).toBe('network');
    expect(classifyHttpStatus(undefined)).toBe('network');
  });
});
