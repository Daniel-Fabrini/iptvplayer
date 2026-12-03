import { describe, expect, it } from 'vitest';
import { idb } from './idb';
import { open, seal } from './secretBox';

describe('secretBox', () => {
  it('round-trips values with a fresh IV each time', async () => {
    const secret = { password: 'hunter2', url: 'http://h/get.php?username=u&password=hunter2' };
    const a = await seal(secret), b = await seal(secret);
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
    expect(JSON.stringify(a)).not.toContain('hunter2');
    expect(await open(a)).toEqual(secret);
  });

  it('seals multi-megabyte values (large channel lists)', async () => {
    const big = Array.from({ length: 20_000 }, (_, i) => ({ key: `k${i}`, url: `http://h/live/u/p/${i}.m3u8`, name: `Channel ${i}` }));
    expect(await open(await seal(big))).toEqual(big);
  });

  it('keeps the key non-extractable', async () => {
    await seal('x');
    const key = await idb.get<CryptoKey>('keys', 'source-secrets-v1');
    expect(key?.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key!)).rejects.toThrow();
  });

  it('binds each blob to its context, so blobs cannot be swapped between sources', async () => {
    const blob = await seal({ password: 'x' }, 'src-a:secret');
    expect(await open(blob, 'src-a:secret')).toEqual({ password: 'x' });
    await expect(open(blob, 'src-b:secret')).rejects.toThrow();
    await expect(open(blob, 'src-a:channels')).rejects.toThrow();
  });

  it('rejects tampered ciphertext', async () => {
    const blob = await seal({ a: 1 });
    const bytes = Uint8Array.from(atob(blob.data), (c) => c.charCodeAt(0));
    bytes[0]! ^= 1;
    await expect(open({ ...blob, data: btoa(String.fromCharCode(...bytes)) })).rejects.toThrow();
  });
});
