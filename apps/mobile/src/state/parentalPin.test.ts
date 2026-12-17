import { beforeEach, describe, expect, it } from 'vitest';
import { hasParentalPin, setParentalPin, verifyParentalPin } from './parentalPin';

describe('parental PIN', () => {
  beforeEach(() => localStorage.clear());

  it('stores a salted hash and verifies only the correct six-digit PIN', async () => {
    await setParentalPin('482916');
    const stored = localStorage.getItem('nexus.parental.pin.v1')!;
    expect(stored).not.toContain('482916');
    expect(hasParentalPin()).toBe(true);
    expect(await verifyParentalPin('482916')).toBe(true);
    expect(await verifyParentalPin('482915')).toBe(false);
  });

  it('rejects PINs that are not exactly six digits', async () => {
    await expect(setParentalPin('1234')).rejects.toThrow('six digits');
    await expect(setParentalPin('abcdef')).rejects.toThrow('six digits');
    expect(hasParentalPin()).toBe(false);
  });
});
