import { b64urlDecode, confirmCode, deriveKey, seal, type SealedMessage } from '../crypto';
import type { PairPayload, StatusResponse } from '../protocol';

/**
 * Phone → TV transport (pure enough to unit-test with a fake fetch). Every hello/submit body is sealed;
 * the counter is time-based and strictly increasing so a reopened page never reuses one.
 */
export type SendResult = { ok: true; status: StatusResponse } | { ok: false; reason: 'gone' | 'rejected' | 'busy' | 'offline' | 'http' };

export class PairClient {
  readonly code: string;
  private readonly key: Uint8Array;
  private last = 0;

  constructor(private readonly sessionId: string, secretB64: string, private readonly base: string, private readonly f: typeof fetch = (...a) => fetch(...a), private readonly now: () => number = Date.now) {
    const secret = b64urlDecode(secretB64);
    this.key = deriveKey(secret, sessionId);
    this.code = confirmCode(secret, sessionId);
    secret.fill(0);
  }

  private counter(): number { this.last = Math.max(this.last + 1, this.now()); return this.last; }

  sealed(message: unknown): SealedMessage { return seal(this.key, this.sessionId, this.counter(), message); }

  private async post(path: string, message: unknown): Promise<SendResult> {
    let res: Response;
    try {
      res = await this.f(`${this.base}/${path}`, { method: 'POST', body: JSON.stringify(this.sealed(message)), headers: { 'Content-Type': 'text/plain' }, cache: 'no-store' });
    } catch {
      return { ok: false, reason: 'offline' };
    }
    if (res.status === 410 || res.status === 404) return { ok: false, reason: 'gone' };
    if (res.status === 403) return { ok: false, reason: 'rejected' };
    if (res.status === 409) return { ok: false, reason: 'busy' };
    if (!res.ok) return { ok: false, reason: 'http' };
    try { return { ok: true, status: (await res.json()) as StatusResponse }; } catch { return { ok: false, reason: 'http' }; }
  }

  hello(): Promise<SendResult> { return this.post('hello', { t: 'hello' }); }
  submit(p: PairPayload): Promise<SendResult> { return this.post('submit', { t: 'config', p }); }

  async status(): Promise<SendResult> {
    let res: Response;
    try { res = await this.f(`${this.base}/status`, { cache: 'no-store' }); } catch { return { ok: false, reason: 'offline' }; }
    if (res.status === 404) return { ok: false, reason: 'gone' };
    try {
      const body = (await res.json()) as StatusResponse;
      return res.status === 410 ? { ok: true, status: body } : res.ok ? { ok: true, status: body } : { ok: false, reason: 'http' };
    } catch {
      return { ok: false, reason: res.status === 410 ? 'gone' : 'http' };
    }
  }
}
