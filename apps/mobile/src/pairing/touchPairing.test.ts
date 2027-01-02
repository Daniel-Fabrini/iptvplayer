import { describe, expect, it } from 'vitest';
import { pairingSupported } from './tvPairing';

describe('pairingSupported on touch devices', () => {
  it('hides "set up from your phone" when the device itself has a touch screen', () => {
    const bridge = { pairingStart: () => '{}' } as unknown as Parameters<typeof pairingSupported>[0];
    const set = (n: number) => Object.defineProperty(navigator, 'maxTouchPoints', { value: n, configurable: true });
    set(5);
    expect(pairingSupported(bridge)).toBe(false);
    set(0);
    expect(pairingSupported(bridge)).toBe(true);
  });
});
