/**
 * Pure helpers for channel navigation in the web player (mirrors NumberEntry / ZapController in the
 * Android player, apps/android/.../PlayerLogic.kt):
 * - numeric entry: up to 5 digits (1–99999), committed after a timeout or with Enter;
 * - lookups only inside the scoped list the player was given (never the whole catalogue);
 * - debounced zapping target computation.
 */
export const MAX_DIGITS = 5;

/** Appends a digit; unchanged when full or not a single digit. */
export function pressDigit(digits: string, d: string, max = MAX_DIGITS): string {
  return /^[0-9]$/.test(d) && digits.length < max ? digits + d : digits;
}

export const backspaceDigit = (digits: string) => digits.slice(0, -1);

/** The entered channel number, or undefined for empty / zero. */
export function commitDigits(digits: string): number | undefined {
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** The channel with that number in the scoped list; undefined when the list does not contain it. */
export function findByNumber<T extends { number?: number }>(list: readonly T[], n: number): T | undefined {
  return list.find((c) => c.number === n);
}

export const wrapIndex = (i: number, size: number) => (size <= 0 ? 0 : ((i % size) + size) % size);

/** Next zap target: moves from the pending target (or the current item) by delta, wrapping. */
export function zapTarget(currentIndex: number, pendingIndex: number | undefined, delta: number, size: number): number {
  return wrapIndex((pendingIndex ?? currentIndex) + delta, size);
}

/** True when keystrokes belong to a text field, so player shortcuts must ignore them. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'image', 'color', 'file'].includes(type);
  }
  return false;
}
