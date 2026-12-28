import { useSyncExternalStore } from 'react';
import type { CanonicalCategory, Channel, EpgIndex, Programme } from '@nexus/core';

/**
 * Pure helpers for Live TV ("Em direto", Module 2): what a channel row and the preview hero say about the
 * programme on air and the ones after it. Only the provider's own guide is used: nothing is invented, and a
 * channel without guide data says so instead of showing empty bars.
 */

/** A channel as Live TV lists it: with its canonical category. */
export interface LiveChannel extends Channel { cat: CanonicalCategory }

/** "11:30–12:30" (times in the UI locale via `fmt`). */
export function timeRange(p: Pick<Programme, 'start' | 'stop'>, fmt: (ms: number) => string): string {
  return `${fmt(p.start)}–${fmt(p.stop)}`;
}

/** 0..1 through a programme at `now` (clamped). */
export function programmeProgress(p: Pick<Programme, 'start' | 'stop'>, now: number): number {
  const len = p.stop - p.start;
  return len > 0 ? Math.min(1, Math.max(0, (now - p.start) / len)) : 0;
}

/** Whole minutes left of a programme on air (rounded up: "1 min" until it ends); 0 once it has ended. */
export function minutesLeft(p: Pick<Programme, 'stop'>, now: number): number {
  return Math.max(0, Math.ceil((p.stop - now) / 60_000));
}

/** Up to `count` programmes that start after `now` (the next one first), within `horizonMs`. */
export function upcoming(epg: Pick<EpgIndex, 'range'> | undefined, epgId: string | undefined, now: number, count: number, horizonMs = 12 * 3_600_000): Programme[] {
  if (!epg || !epgId || count <= 0) return [];
  const out: Programme[] = [];
  for (const p of epg.range(epgId, now, now + horizonMs)) {
    if (p.start > now) out.push(p);
    if (out.length >= count) break;
  }
  return out;
}

/** Episode line of a programme ("S2 E5 · The Return"), from the guide's own fields; '' when it has none. */
export function episodeLine(p: Pick<Programme, 'episode' | 'subtitle' | 'title'>): string {
  const sub = p.subtitle && p.subtitle.trim() !== p.title.trim() ? p.subtitle.trim() : '';
  return [p.episode?.trim() ?? '', sub].filter(Boolean).join(' · ');
}

/**
 * The channel the TV preview hero shows: the one the viewer selected when it is still in the list, else the
 * first channel of the list (so the hero is never an empty box while there are channels).
 */
export function heroChannel<C extends { key: string }>(selected: C | null, visible: readonly C[], visibleKeys: ReadonlySet<string>): C | undefined {
  if (selected && visibleKeys.has(selected.key)) return selected;
  return visible[0];
}

/**
 * The channel selected in the list (TV: the focused row; phone: the previewed one). A tiny external store, so
 * a focus move re-renders only the preview hero and the two rows whose highlight changes, never the screen.
 */
export class Selection<C extends { key: string }> {
  private value: C | null = null;
  private readonly listeners = new Set<() => void>();
  get = (): C | null => this.value;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  set(next: C | null): void {
    if (next === this.value) return;
    this.value = next;
    this.listeners.forEach((l) => l());
  }
}

export function useSelected<C extends { key: string }>(s: Selection<C>): C | null {
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}

export function useIsSelected(s: Selection<{ key: string }>, key: string): boolean {
  const read = () => s.get()?.key === key;
  return useSyncExternalStore(s.subscribe, read, read);
}
