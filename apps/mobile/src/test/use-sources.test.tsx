import { act, renderHook } from '@testing-library/react';
import type { SourceRecord } from '@nexus/core';
import { useSources } from '../sources/useSources';

// Counts the hook's state updates while `on` is set (React itself ignores an update to an unmounted component
// silently, so the call is what has to be observed: after a test environment is torn down it throws).
const updates = vi.hoisted(() => ({ on: false, calls: 0 }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const useState = ((initial: unknown) => {
    const [value, set] = actual.useState(initial);
    return [value, (next: unknown) => { if (updates.on) updates.calls++; set(next); }];
  }) as typeof actual.useState;
  return { ...actual, useState };
});

interface FakeManager {
  list: ReturnType<typeof vi.fn<() => Promise<SourceRecord[]>>>;
  subscribe: ReturnType<typeof vi.fn<(fn: () => void) => () => void>>;
  listeners: Set<() => void>;
  resolve(sources: SourceRecord[]): void;
  reject(error: Error): void;
}
const current = vi.hoisted(() => ({ manager: undefined as unknown }));
vi.mock('../data/DataContext', () => ({ useSourceManager: () => current.manager }));

/** A manager whose last list() call settles only when the test says so. */
function fakeManager(): FakeManager {
  let settle: { resolve(s: SourceRecord[]): void; reject(e: Error): void } | undefined;
  const listeners = new Set<() => void>();
  return {
    list: vi.fn(() => new Promise<SourceRecord[]>((resolve, reject) => { settle = { resolve, reject }; })),
    subscribe: vi.fn((fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; }),
    listeners,
    resolve: (s) => settle?.resolve(s),
    reject: (e) => settle?.reject(e),
  };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const source = { id: 's1', name: 'Mock' } as SourceRecord;

describe('useSources', () => {
  afterEach(() => { updates.on = false; updates.calls = 0; current.manager = undefined; });

  it('reads the list on mount, re-reads on every change the manager reports and stops listening on unmount', async () => {
    const m = fakeManager();
    current.manager = m;
    const { result, unmount } = renderHook(() => useSources());
    expect(m.list).toHaveBeenCalledTimes(1);
    await act(async () => { m.resolve([source]); await flush(); });
    expect(result.current.sources).toEqual([source]);
    act(() => { for (const fn of m.listeners) fn(); });
    expect(m.list).toHaveBeenCalledTimes(2);
    await act(async () => { m.reject(new Error('unreadable')); await flush(); });
    expect(result.current.sources).toEqual([source]);
    expect(result.current.error?.message).toBe('unreadable');
    unmount();
    expect(m.listeners.size).toBe(0);
  });

  it('a read that settles after unmount sets no state and raises nothing', async () => {
    const error = vi.spyOn(console, 'error');
    const m = fakeManager();
    current.manager = m;
    const { unmount } = renderHook(() => useSources());
    unmount();
    updates.on = true;
    m.resolve([source]);
    await flush();
    expect(updates.calls).toBe(0);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('a read that fails after unmount sets no state either', async () => {
    const m = fakeManager();
    current.manager = m;
    const { result, unmount } = renderHook(() => useSources());
    act(() => { result.current.reload(); }); // a retry still pending when the page closes
    unmount();
    updates.on = true;
    m.reject(new Error('closed'));
    await flush();
    expect(updates.calls).toBe(0);
  });
});
