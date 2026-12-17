import { backspaceDigit, commitDigits, findByNumber, isTypingTarget, pressDigit, wrapIndex, zapTarget } from './channelEntry';

describe('numeric channel entry', () => {
  it('accepts up to five digits and commits 1–99999', () => {
    let d = '';
    for (const k of '123456') d = pressDigit(d, k);
    expect(d).toBe('12345');
    expect(commitDigits(d)).toBe(12345);
    expect(pressDigit('1', 'x')).toBe('1');
    expect(commitDigits('')).toBeUndefined();
    expect(commitDigits('000')).toBeUndefined();
    expect(commitDigits('007')).toBe(7);
  });

  it('removes the last digit', () => {
    expect(backspaceDigit('42')).toBe('4');
    expect(backspaceDigit('4')).toBe('');
    expect(backspaceDigit('')).toBe('');
  });

  it('finds numbers only inside the scoped list', () => {
    const scoped = [{ key: 'a', number: 1 }, { key: 'b', number: 123 }, { key: 'c' }];
    expect(findByNumber(scoped, 123)?.key).toBe('b');
    expect(findByNumber(scoped, 2)).toBeUndefined();
  });

  it('computes debounced zap targets from the pending target', () => {
    expect(zapTarget(5, undefined, 1, 10)).toBe(6);
    expect(zapTarget(5, 6, 1, 10)).toBe(7);
    expect(zapTarget(0, undefined, -1, 10)).toBe(9);
    expect(wrapIndex(10, 10)).toBe(0);
    expect(wrapIndex(3, 0)).toBe(0);
  });

  it('recognises text fields so digits typed there are not treated as channel numbers', () => {
    const input = document.createElement('input');
    const checkbox = Object.assign(document.createElement('input'), { type: 'checkbox' });
    const area = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(area)).toBe(true);
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(checkbox)).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
