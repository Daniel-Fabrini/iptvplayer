import { useSyncExternalStore } from 'react';
import type { MatchNotice, NoticeType } from '@nexus/core';

/** In-app notifications (nexus.matchday.inbox.v1): unique by key, newest first, at most 100. */
export interface InboxItem extends MatchNotice { read: boolean }

export const INBOX_KEY = 'nexus.matchday.inbox.v1';
export const INBOX_MAX = 100;
const TYPES: readonly NoticeType[] = ['reminder30', 'reminder15', 'reminder5', 'started', 'postponed', 'cancelled', 'time_changed'];

/** Validates one notice (from storage or from the Android shell). */
export function sanitizeNotice(v: unknown): MatchNotice | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const ok = typeof o.key === 'string' && o.key.length > 0 && o.key.length <= 200
    && typeof o.matchId === 'string' && /^[\w:.-]{1,64}$/.test(o.matchId)
    && TYPES.includes(o.type as NoticeType)
    && typeof o.at === 'number' && Number.isFinite(o.at) && typeof o.start === 'number' && Number.isFinite(o.start);
  return ok ? { key: o.key as string, type: o.type as NoticeType, matchId: o.matchId as string, at: o.at as number, start: o.start as number } : undefined;
}

function normalise(list: readonly InboxItem[]): InboxItem[] {
  const seen = new Set<string>();
  const out: InboxItem[] = [];
  for (const x of [...list].sort((a, b) => b.at - a.at)) {
    if (seen.has(x.key)) continue;
    seen.add(x.key);
    out.push(x);
    if (out.length >= INBOX_MAX) break;
  }
  return out;
}

function read(): InboxItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INBOX_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return normalise(raw.flatMap((x) => { const n = sanitizeNotice(x); return n ? [{ ...n, read: (x as { read?: unknown }).read === true }] : []; }));
  } catch { return []; }
}

let items = read();
const listeners = new Set<() => void>();
function commit(next: InboxItem[]) {
  items = next;
  try { localStorage.setItem(INBOX_KEY, JSON.stringify(next)); } catch { /* keep in memory */ }
  listeners.forEach((l) => l());
}

export const inbox = {
  get: () => items,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  reload() { items = read(); listeners.forEach((l) => l()); },
  /** Adds notices whose key is new; returns the ones actually added. */
  add(notices: readonly MatchNotice[]): MatchNotice[] {
    const known = new Set(items.map((x) => x.key));
    const fresh: MatchNotice[] = [];
    for (const n of notices) {
      const s = sanitizeNotice(n);
      if (s && !known.has(s.key)) { known.add(s.key); fresh.push(s); }
    }
    if (fresh.length) commit(normalise([...fresh.map((n) => ({ ...n, read: false })), ...items]));
    return fresh;
  },
  /** A notice delivered by the Android shell (window.__nexusMatchday). */
  receiveNative(json: string): boolean {
    let o: unknown;
    try { o = JSON.parse(json); } catch { return false; }
    const n = sanitizeNotice(o);
    if (!n) return false;
    inbox.add([n]);
    return true;
  },
  markRead(key: string) { if (items.some((x) => x.key === key && !x.read)) commit(items.map((x) => (x.key === key ? { ...x, read: true } : x))); },
  markAllRead() { if (items.some((x) => !x.read)) commit(items.map((x) => ({ ...x, read: true }))); },
  clear() { commit([]); },
  unread: () => items.filter((x) => !x.read).length,
};

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === INBOX_KEY) inbox.reload(); });

export function useInbox(): InboxItem[] {
  return useSyncExternalStore(inbox.subscribe, inbox.get, inbox.get);
}
