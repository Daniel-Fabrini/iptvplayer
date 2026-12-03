const STORAGE_KEY = 'nexus.parental.pin.v1';
const ITERATIONS = 210_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function derive(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt).buffer, iterations: ITERATIONS }, material, 256));
}
export function hasParentalPin(): boolean {
  try { return !!localStorage.getItem(STORAGE_KEY); } catch { return false; }
}
export async function setParentalPin(pin: string): Promise<void> {
  if (!/^\d{6}$/.test(pin)) throw new Error('PIN must contain exactly six digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt);
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ salt: toBase64(salt), hash: toBase64(hash) }));
}
export async function verifyParentalPin(pin: string): Promise<boolean> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || !/^\d{6}$/.test(pin)) return false;
    const record = JSON.parse(raw) as { salt: string; hash: string };
    const actual = await derive(pin, fromBase64(record.salt));
    const expected = fromBase64(record.hash);
    return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
  } catch { return false; }
}

const LOCKED_CHANNELS_KEY = 'nexus.parental.locked-channels.v1';

export function getLockedChannels(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOCKED_CHANNELS_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function setChannelLocked(channelKey: string, locked: boolean): void {
  const current = getLockedChannels();
  const next = locked ? [...new Set([...current, channelKey])] : current.filter((key) => key !== channelKey);
  localStorage.setItem(LOCKED_CHANNELS_KEY, JSON.stringify(next));
}
