import type { SourceRecord } from '@nexus/core';
import type { NexusAndroidBridge } from '../native/bridge';
import type { NewSource, SourceManager } from '../sources/SourceManager';
import { errorInfoOf } from '../sources/text';
import { parsePairLocation, parsePayload, summaryHost, type PairPayload, type ResultKey } from './protocol';

/**
 * TV side of "Configurar através do telemóvel". The Android shell runs the LAN server and the crypto
 * (PairingServer.kt); this controller drives the screen: start → waiting → connected (code) → received
 * (summary, confirm on TV) → validating → importing → done | failed. Every import adds a NEW source;
 * existing sources are never touched, and a source that fails validation is removed again.
 */
export interface PairingInfo { sessionId: string; url: string; ip: string; port: number; expiresAt: number }

export type StartError = 'unsupported' | 'no-network' | 'no-ipv4' | 'port' | 'busy' | 'other';

export type PairingState =
  | { step: 'idle' }
  | { step: 'unavailable'; reason: StartError }
  | { step: 'waiting'; info: PairingInfo }
  | { step: 'connected'; info: PairingInfo; code: string }
  | { step: 'received'; info: PairingInfo; code: string; payload: PairPayload; summary: PairSummary }
  | { step: 'validating' | 'importing'; info: PairingInfo; summary: PairSummary }
  | { step: 'done'; info: PairingInfo; source: SourceRecord }
  | { step: 'failed'; info?: PairingInfo; error: unknown; result: ResultKey }
  | { step: 'expired' }
  | { step: 'error'; reason: 'burned' | 'stopped' | 'server' | 'invalid' };

/** Safe to show on screen: no username, no password, no path or query. */
export interface PairSummary { type: PairPayload['type']; name: string; host: string }

export type PairingEvent =
  | { type: 'connected'; sessionId: string; code: string }
  | { type: 'payload'; sessionId: string; payload: unknown }
  | { type: 'expired'; sessionId: string }
  | { type: 'error'; sessionId: string; code: string };

declare global {
  interface Window { __nexusPairing?: (json: string) => boolean }
}

/** Optional bridge methods (shell 0.9+). */
export interface PairingBridge {
  pairingStart?(): string;
  pairingStop?(): boolean;
  pairingResult?(sessionId: string, ok: boolean, resultKey: string): boolean;
}

/** A touch screen (phone/tablet): typing the list there is direct, so "set up from your phone" is TV-only. TVs report no touch points. */
const touchDevice = (): boolean => typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
export const pairingSupported = (bridge: (NexusAndroidBridge & PairingBridge) | undefined): boolean =>
  typeof bridge?.pairingStart === 'function' && !touchDevice();

/**
 * Where "Adicionar fonte" goes. On a TV (no touch, shell with pairing) typing a list with the remote is
 * the hard way, so the QR flow is the default and manual entry is the secondary choice
 * (`/sources/new?manual=1`). Phones keep the form.
 */
export const MANUAL_ADD_PATH = '/sources/new?manual=1';
export function addSourcePath(bridge: (NexusAndroidBridge & PairingBridge) | undefined): string {
  return pairingSupported(bridge) ? '/sources/pair' : '/sources/new';
}

/** Parses pairingStart()'s JSON. The URL must carry the secret only in its fragment. */
export function parseStart(json: string): PairingInfo | StartError {
  let o: Record<string, unknown>;
  try { o = JSON.parse(json) as Record<string, unknown>; } catch { return 'other'; }
  if (!o || typeof o !== 'object') return 'other';
  if (typeof o.error === 'string') return (['no-network', 'no-ipv4', 'port', 'busy'] as const).find((e) => e === o.error) ?? 'other';
  const { sessionId, url, ip, port, expiresAt } = o;
  if (typeof sessionId !== 'string' || typeof url !== 'string' || typeof ip !== 'string' || typeof port !== 'number' || typeof expiresAt !== 'number') return 'other';
  let u: URL;
  try { u = new URL(url); } catch { return 'other'; }
  const loc = parsePairLocation(u.pathname, u.hash);
  if (u.protocol !== 'http:' || u.hostname !== ip || Number(u.port) !== port || u.search || !loc || loc.sessionId !== sessionId) return 'other';
  return { sessionId, url, ip, port, expiresAt };
}

export function summarize(p: PairPayload): PairSummary {
  return { type: p.type, name: p.name, host: summaryHost(p) };
}

/** Maps an import failure to the key sent back to the phone. */
export function resultKeyOf(e: unknown): ResultKey {
  const { code } = errorInfoOf(e);
  if (code === 'auth' || code === 'expired') return 'auth';
  if (code === 'network' || code === 'server' || code === 'not-found') return 'network';
  if (code === 'empty') return 'empty';
  if (code === 'invalid-playlist' || code === 'invalid-input') return 'invalid';
  return 'other';
}

export interface ControllerDeps {
  bridge: PairingBridge | undefined;
  manager: Pick<SourceManager, 'add' | 'sync' | 'remove' | 'subscribeProgress' | 'syncPhase'>;
  now?: () => number;
}

export class PairingController {
  private state: PairingState = { step: 'idle' };
  private listeners = new Set<() => void>();
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private code = '';

  constructor(private readonly deps: ControllerDeps) { this.now = deps.now ?? Date.now; }

  get = () => this.state;
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  private set(s: PairingState) { this.state = s; this.listeners.forEach((l) => l()); }

  private get info(): PairingInfo | undefined { return 'info' in this.state ? this.state.info : undefined; }

  /** Starts a new session (stopping any previous one). */
  start(): void {
    this.stopServer();
    const b = this.deps.bridge;
    if (!b?.pairingStart) return this.set({ step: 'unavailable', reason: 'unsupported' });
    let r: PairingInfo | StartError;
    try { r = parseStart(b.pairingStart()); } catch { r = 'other'; }
    if (typeof r === 'string') return this.set({ step: 'unavailable', reason: r });
    this.code = '';
    this.set({ step: 'waiting', info: r });
    this.timer = setInterval(() => this.tick(), 1000);
  }

  /** Expiry is enforced by the shell; this only keeps the screen honest if an event is lost. */
  tick(): void {
    const info = this.info;
    if (info && (this.state.step === 'waiting' || this.state.step === 'connected') && this.now() >= info.expiresAt) {
      this.stopServer();
      this.set({ step: 'expired' });
    }
  }

  /** Called with window.__nexusPairing events from the shell. False for events of another session. */
  handle(ev: PairingEvent): boolean {
    const info = this.info;
    if (!info || ev.sessionId !== info.sessionId) return false;
    const s = this.state;
    switch (ev.type) {
      case 'connected':
        if (s.step !== 'waiting' && s.step !== 'connected' && s.step !== 'failed') return false;
        if (!/^\d{4}$/.test(ev.code)) return false;
        this.code = ev.code;
        this.set({ step: 'connected', info, code: ev.code });
        return true;
      case 'payload': {
        if (s.step !== 'connected' && s.step !== 'failed') return false;
        const payload = parsePayload(ev.payload);
        const code = this.code;
        if (!payload) { this.report(info, false, 'invalid'); this.set({ step: 'failed', info, error: undefined, result: 'invalid' }); return false; }
        this.set({ step: 'received', info, code, payload, summary: summarize(payload) });
        return true;
      }
      case 'expired':
        if (s.step === 'done' || s.step === 'validating' || s.step === 'importing') return false;
        this.clearTimer();
        this.set({ step: 'expired' });
        return true;
      case 'error':
        this.clearTimer();
        this.set({ step: 'error', reason: ev.code === 'burned' || ev.code === 'stopped' || ev.code === 'server' ? ev.code : 'invalid' });
        return true;
    }
  }

  /** The viewer refused the configuration on the TV: the phone is told, and may send again. */
  reject(): void {
    const s = this.state;
    if (s.step !== 'received') return;
    this.report(s.info, false, 'rejected');
    this.set({ step: 'connected', info: s.info, code: s.code });
  }

  /**
   * The viewer confirmed on the TV (code matches, declares authorisation): add a NEW source, sync it to
   * validate, report the result to the phone. On failure the new source is removed again.
   */
  async confirm(declaredAuthorized: boolean): Promise<void> {
    const s = this.state;
    if (s.step !== 'received' || !declaredAuthorized) return;
    const { info, payload, summary } = s;
    this.set({ step: 'validating', info, summary });
    const input: NewSource = payload.type === 'xtream'
      ? { type: 'xtream', name: payload.name, server: payload.server, username: payload.username, password: payload.password, declaredAuthorized: true }
      : { type: 'm3u-url', name: payload.name, url: payload.url, declaredAuthorized: true };
    let id: string | undefined;
    let off: (() => void) | undefined;
    try {
      id = (await this.deps.manager.add(input)).id;
      const sid = id;
      off = this.deps.manager.subscribeProgress(() => {
        const p = this.deps.manager.syncPhase(sid);
        if ((p === 'catalogue' || p === 'guide' || p === 'saving') && this.state.step === 'validating') this.set({ step: 'importing', info, summary });
      });
      const source = await this.deps.manager.sync(id);
      off();
      this.report(info, true, 'ok');
      this.set({ step: 'done', info, source });
      // The shell closes the session after the phone has seen the result.
    } catch (e) {
      off?.();
      if (id) await this.deps.manager.remove(id).catch(() => undefined);
      const result = resultKeyOf(e);
      this.report(info, false, result);
      this.set({ step: 'failed', info, error: e, result });
    }
  }

  private report(info: PairingInfo, ok: boolean, key: ResultKey) {
    try { this.deps.bridge?.pairingResult?.(info.sessionId, ok, key); } catch { /* older shell */ }
  }

  private clearTimer() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  private stopServer() {
    this.clearTimer();
    try { this.deps.bridge?.pairingStop?.(); } catch { /* ignore */ }
  }

  /** Cancel / leaving the screen. */
  stop(): void {
    this.stopServer();
    this.set({ step: 'idle' });
  }

  /** Receives the shell's events while the screen is open. */
  install(): () => void {
    window.__nexusPairing = (json: string) => {
      let ev: PairingEvent;
      try { ev = JSON.parse(json) as PairingEvent; } catch { return false; }
      return !!ev && typeof ev === 'object' && typeof ev.sessionId === 'string' && this.handle(ev);
    };
    return () => { delete window.__nexusPairing; };
  }
}
