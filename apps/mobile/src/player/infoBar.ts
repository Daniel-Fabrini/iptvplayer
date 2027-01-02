import type { NowNext, Programme } from '@nexus/core';
import { minutesLeft, programmeProgress } from '../screens/live/liveModel';

/**
 * What the web player's overlays say (Module 8, "Leitor"), as pure data so the layout stays dumb and testable.
 * Same rules as the native info bar (PlayerInfoBarLogic.kt): only the provider's guide is used, a row without
 * guide data is absent (never a placeholder), and times are formatted by the caller (UI locale).
 */

export interface InfoSlot { title: string; start: number; stop: number }

export interface LiveInfo {
  /** The programme on air now, with its 0..1 progress and whole minutes left (at least 1 while it is on). */
  now?: InfoSlot & { progress: number; minutesLeft: number };
  next?: InfoSlot;
}

const slot = (p: Programme): InfoSlot => ({ title: p.title, start: p.start, stop: p.stop });

/** The live banner's guide part at `at`; empty when the channel has no guide (the banner then shows only the channel). */
export function liveInfo(nn: NowNext | undefined, at: number): LiveInfo {
  if (!nn) return {};
  const now = nn.now && nn.now.start <= at && at < nn.now.stop ? nn.now : undefined;
  const next = nn.next && nn.next.stop > at ? nn.next : undefined;
  return {
    ...(now ? { now: { ...slot(now), progress: programmeProgress(now, at), minutesLeft: Math.max(1, minutesLeft(now, at)) } } : {}),
    ...(next ? { next: slot(next) } : {}),
  };
}

export interface VodTimes {
  /** Played part, 0..100 (%), for the gold fill. */
  played: number;
  /** Played + buffered ahead, 0..100 (%), for the lighter buffered fill. */
  buffered: number;
  /** Seconds left (never negative). */
  remaining: number;
}

/** The transport bar of a film / episode; zeros while the duration is unknown. */
export function vodTimes(currentTime: number, duration: number, bufferedAhead = 0): VodTimes {
  if (!Number.isFinite(duration) || duration <= 0) return { played: 0, buffered: 0, remaining: 0 };
  const at = Math.min(Math.max(0, Number.isFinite(currentTime) ? currentTime : 0), duration);
  const ahead = Math.max(0, Number.isFinite(bufferedAhead) ? bufferedAhead : 0);
  const pct = (s: number) => Math.round((Math.min(duration, s) / duration) * 1000) / 10;
  return { played: pct(at), buffered: pct(at + ahead), remaining: duration - at };
}
