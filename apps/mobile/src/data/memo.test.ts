import { _clearSharedMemo, perList, sharedMemo } from './memo';

beforeEach(() => _clearSharedMemo());

describe('perList', () => {
  it('computes once per list object', () => {
    let calls = 0;
    const count = perList((l: readonly number[]) => { calls++; return l.length; });
    const a = [1, 2, 3];
    expect(count(a)).toBe(3);
    expect(count(a)).toBe(3);
    expect(calls).toBe(1);
    expect(count([1])).toBe(1);
    expect(calls).toBe(2);
  });
});

describe('sharedMemo', () => {
  it('keeps the value while every dependency is the same, across callers (a screen leaving and coming back)', () => {
    let calls = 0;
    const list = [1, 2];
    const visit = (l: readonly number[], n: number) => sharedMemo('test:sum', [l, n], () => { calls++; return { sum: l.reduce((a, b) => a + b, 0) + n }; });
    const first = visit(list, 1);
    expect(visit(list, 1)).toBe(first);
    expect(calls).toBe(1);
    expect(visit(list, 2)).toEqual({ sum: 5 });
    expect(visit([...list], 2)).toEqual({ sum: 5 });
    expect(calls).toBe(3);
  });

  it('keeps one value per slot', () => {
    const a = sharedMemo('test:a', [1], () => ({ v: 'a' }));
    const b = sharedMemo('test:b', [1], () => ({ v: 'b' }));
    expect(sharedMemo('test:a', [1], () => ({ v: 'other' }))).toBe(a);
    expect(sharedMemo('test:b', [1], () => ({ v: 'other' }))).toBe(b);
    expect(sharedMemo('test:a', [1, 2], () => ({ v: 'longer' }))).toEqual({ v: 'longer' });
  });
});
