import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppBar, Button, IconButton, OptionList, Switch, TextArea, TextField } from '@nexus/ui';
import { formatTimeOfDay, zapStats } from '@nexus/core';
import { formatNumber, useT, type MessageKey } from '../i18n';
import { autoFrameRateOptions, nativeBridge } from '../native/bridge';
import { useZapTimes, zapTimes } from '../state/playbackMemory';
import {
  BUFFER_LIMITS, BUFFER_PROFILES, MAX_HEADERS, NUMBER_TIMEOUT, clampBuffer, headersToLines, isValidLanguage, isValidUserAgent,
  parseHeaderLines, playerPrefs, usePlayerPrefs, type AspectPref, type BufferMs, type BufferProfile, type DecoderPref, type ExternalPlayerPref,
} from '../state/playerPrefs';
import './player-settings.css';

const PROFILES: readonly BufferProfile[] = ['auto', 'stable', 'unstable', 'custom'];
const ASPECTS: readonly AspectPref[] = ['auto', 'fit', 'fill', 'stretch'];
const DECODERS: readonly DecoderPref[] = ['auto', 'hardware', 'software'];

/** Settings → Player. Changes are validated and saved at once; the Android player reads them with each request. */
export function PlayerSettings() {
  const t = useT();
  const navigate = useNavigate();
  const prefs = usePlayerPrefs();
  // Buffer, network, decoder and external-app options only exist in the Android app's native player.
  const native = !!nativeBridge();
  const [status, setStatus] = useState<string>();
  // Only offered when the device can really switch its refresh rate (no control that does nothing).
  const [afr] = useState(() => autoFrameRateOptions());

  const reset = () => { playerPrefs.reset(); setStatus(t('playerSettings.resetDone')); };

  return (
    <div className="screen screen--player-settings">
      <div className="sticky-top">
        <AppBar
          leading={<IconButton icon="back" label={t('common.back')} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/settings'))} />}
          title={<h1 className="nx-title2">{t('playerSettings.title')}</h1>} />
      </div>

      {!native && <p className="player-settings__note" role="note">{t('playerSettings.nativeOnly')}</p>}

      {(['live', 'vod'] as const).map((type) => (
        <section key={type} className="settings-section" aria-labelledby={`ps-${type}`}>
          <h2 id={`ps-${type}`} className="nx-overline">{t(type === 'live' ? 'playerSettings.live' : 'playerSettings.vod')}</h2>
          <NativeOnly native={native}>
            <h3 className="player-settings__label">{t('playerSettings.buffer')}</h3>
            <OptionList label={`${t('playerSettings.buffer')} · ${t(type === 'live' ? 'playerSettings.live' : 'playerSettings.vod')}`}
              value={prefs[type].bufferProfile} onChange={(v) => playerPrefs.update({ [type]: { bufferProfile: v } })}
              options={PROFILES.map((p) => ({ value: p, label: t(`playerSettings.buffer.${p}` as MessageKey), detail: bufferDetail(t, p, type) }))} />
            {prefs[type].bufferProfile === 'custom' && (
              <CustomBuffer value={prefs[type].custom} onChange={(custom) => playerPrefs.update({ [type]: { custom } })} />
            )}
          </NativeOnly>
          <h3 className="player-settings__label">{t('playerSettings.aspect')}</h3>
          <OptionList label={`${t('playerSettings.aspect')} · ${t(type === 'live' ? 'playerSettings.live' : 'playerSettings.vod')}`}
            value={prefs[type].aspect} onChange={(v) => playerPrefs.update({ [type]: { aspect: v } })}
            options={ASPECTS.map((a) => ({ value: a, label: t(`player.aspect.${a}` as MessageKey) }))} />
        </section>
      ))}

      <section className="settings-section" aria-labelledby="ps-network">
        <h2 id="ps-network" className="nx-overline">{t('playerSettings.network')}</h2>
        <NativeOnly native={native}>
          <UserAgentField value={prefs.userAgent} />
          <HeadersField value={prefs.headers} />
        </NativeOnly>
      </section>

      <section className="settings-section" aria-labelledby="ps-decoder">
        <h2 id="ps-decoder" className="nx-overline">{t('playerSettings.decoder')}</h2>
        <NativeOnly native={native}>
          <OptionList label={t('playerSettings.decoder')} value={prefs.decoder} onChange={(decoder) => playerPrefs.update({ decoder })}
            options={DECODERS.map((d) => ({ value: d, label: t(`playerSettings.decoder.${d}` as MessageKey), detail: t(`playerSettings.decoder.${d}Detail` as MessageKey) }))} />
        </NativeOnly>
      </section>

      <section className="settings-section" aria-labelledby="ps-languages">
        <h2 id="ps-languages" className="nx-overline">{t('playerSettings.languages')}</h2>
        <LanguageField label={t('playerSettings.audioLanguage')} value={prefs.audioLanguage} onSave={(audioLanguage) => playerPrefs.update({ audioLanguage })} />
        <LanguageField label={t('playerSettings.subtitleLanguage')} value={prefs.subtitleLanguage} onSave={(subtitleLanguage) => playerPrefs.update({ subtitleLanguage })} />
        <SwitchRow label={t('playerSettings.subtitles')} checked={prefs.subtitles} onChange={(subtitles) => playerPrefs.update({ subtitles })} />
      </section>

      {afr.length > 0 && (
        <section className="settings-section" aria-labelledby="ps-afr">
          <h2 id="ps-afr" className="nx-overline">{t('playerSettings.afr')}</h2>
          <OptionList label={t('playerSettings.afr')} value={prefs.autoFrameRate} onChange={(autoFrameRate) => playerPrefs.update({ autoFrameRate })}
            options={afr.map((v) => ({ value: v, label: t(`playerSettings.afr.${v}` as MessageKey), detail: t(`playerSettings.afr.${v}Detail` as MessageKey) }))} />
        </section>
      )}

      <section className="settings-section" aria-labelledby="ps-channels">
        <h2 id="ps-channels" className="nx-overline">{t('playerSettings.channels')}</h2>
        <label className="player-settings__range">
          <span>{t('playerSettings.numberTimeout')}</span>
          <input type="range" min={NUMBER_TIMEOUT.low} max={NUMBER_TIMEOUT.high} step={NUMBER_TIMEOUT.step} value={prefs.numberTimeoutMs}
            aria-valuetext={t('playerSettings.seconds', { seconds: prefs.numberTimeoutMs / 1000 })}
            onChange={(e) => playerPrefs.update({ numberTimeoutMs: Number(e.target.value) })} />
          <output>{t('playerSettings.seconds', { seconds: prefs.numberTimeoutMs / 1000 })}</output>
        </label>
      </section>

      <section className="settings-section" aria-labelledby="ps-preview">
        <h2 id="ps-preview" className="nx-overline">{t('playerSettings.channelPreview')}</h2>
        <SwitchRow label={t('playerSettings.channelPreview')} checked={prefs.channelPreview} onChange={(channelPreview) => playerPrefs.update({ channelPreview })} />
        <p className="inline-note">{t('playerSettings.channelPreviewHint')}</p>
      </section>

      <section className="settings-section" aria-labelledby="ps-series">
        <h2 id="ps-series" className="nx-overline">{t('playerSettings.series')}</h2>
        <SwitchRow label={t('playerSettings.autoNext')} checked={prefs.autoNext} onChange={(autoNext) => playerPrefs.update({ autoNext })} />
      </section>

      <section className="settings-section" aria-labelledby="ps-external">
        <h2 id="ps-external" className="nx-overline">{t('playerSettings.external')}</h2>
        <NativeOnly native={native}>
          <OptionList label={t('playerSettings.external')} value={prefs.externalPlayer} onChange={(externalPlayer) => playerPrefs.update({ externalPlayer })}
            options={externalOptions(prefs.externalPlayer).map((v) => ({ value: v, label: t(`playerSettings.external.${v}` as MessageKey), detail: t(`playerSettings.external.${v}Detail` as MessageKey) }))} />
        </NativeOnly>
      </section>

      <ZapTimes />

      <section className="settings-section">
        <Button variant="secondary" onClick={reset}>{t('common.reset')}</Button>
        <p className="nx-caption nx-muted" role="status">{status}</p>
      </section>
    </div>
  );
}

/** "Without asking" is only offered once the viewer chose it in the player's warning; it is never granted here. */
const externalOptions = (current: ExternalPlayerPref): ExternalPlayerPref[] => (current === 'direct' ? ['ask', 'direct', 'off'] : ['ask', 'off']);

function bufferDetail(t: ReturnType<typeof useT>, p: BufferProfile, type: 'live' | 'vod'): string {
  const base = t(`playerSettings.buffer.${p}Detail` as MessageKey);
  if (p !== 'stable' && p !== 'unstable') return base;
  const b = BUFFER_PROFILES[type][p];
  return `${base} · ${b.minMs / 1000}–${b.maxMs / 1000} s`;
}

/** Options the device cannot honour are shown disabled with the note above, never hidden. */
/** Measured "channel selected → first frame" times (this device only; nothing is estimated). */
function ZapTimes() {
  const t = useT();
  const samples = useZapTimes();
  const stats = zapStats(samples);
  const ms = (v: number) => t('playerSettings.zap.ms', { ms: formatNumber(Math.round(v)) });
  return (
    <section className="settings-section" aria-labelledby="ps-zap">
      <h2 id="ps-zap" className="nx-overline">{t('playerSettings.zap')}</h2>
      <p className="nx-caption nx-muted">{t('playerSettings.zap.hint')}</p>
      {samples.length === 0 ? <p className="nx-muted" role="status">{t('playerSettings.zap.empty')}</p> : (<>
        <p role="status">
          {stats.zapMedianMs !== undefined && <span>{t('playerSettings.zap.medianZap', { value: ms(stats.zapMedianMs) })} </span>}
          {stats.startMedianMs !== undefined && <span>{t('playerSettings.zap.medianStart', { value: ms(stats.startMedianMs) })}</span>}
        </p>
        <ol className="player-settings__zaps">
          {[...samples].reverse().map((z, i) => (
            <li key={i} className="nx-caption">
              <span>{formatTimeOfDay(z.at)}</span>
              <span>{t(z.kind === 'start' ? 'playerSettings.zap.start' : 'playerSettings.zap.change')} · {t(z.engine === 'native' ? 'playerSettings.zap.native' : 'playerSettings.zap.web')}</span>
              <strong>{ms(z.ms)}</strong>
            </li>
          ))}
        </ol>
        <div className="row"><Button variant="secondary" onClick={() => zapTimes.clear()}>{t('playerSettings.zap.clear')}</Button></div>
      </>)}
    </section>
  );
}

function NativeOnly({ native, children }: { native: boolean; children: ReactNode }) {
  return <fieldset className="player-settings__group" disabled={!native} aria-disabled={!native || undefined}>{children}</fieldset>;
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="row setting-row">
      <span>{label}</span>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

function CustomBuffer({ value, onChange }: { value: BufferMs; onChange: (v: BufferMs) => void }) {
  const t = useT();
  const [draft, setDraft] = useState({ minMs: String(value.minMs), maxMs: String(value.maxMs), playbackMs: String(value.playbackMs) });
  useEffect(() => setDraft({ minMs: String(value.minMs), maxMs: String(value.maxMs), playbackMs: String(value.playbackMs) }), [value]);
  // Clamped on save (the same rules as the store and the Android player); the fields then show the saved values.
  const n = (s: string) => (s === '' ? undefined : Number(s));
  const save = () => onChange(clampBuffer({ minMs: n(draft.minMs), maxMs: n(draft.maxMs), playbackMs: n(draft.playbackMs) }, value));
  const field = (k: keyof BufferMs, label: MessageKey) => (
    <TextField label={t(label)} inputMode="numeric" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value.replace(/[^0-9]/g, '') })} onBlur={save} />
  );
  return (
    <div className="player-settings__custom">
      {field('minMs', 'playerSettings.bufferMin')}
      {field('maxMs', 'playerSettings.bufferMax')}
      {field('playbackMs', 'playerSettings.bufferPlayback')}
      <p className="nx-caption nx-muted">{t('playerSettings.bufferHint', { low: BUFFER_LIMITS.playbackLow, high: BUFFER_LIMITS.maxHigh })}</p>
    </div>
  );
}

function UserAgentField({ value }: { value: string }) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const valid = isValidUserAgent(draft);
  return (
    <TextField label={t('playerSettings.userAgent')} value={draft} maxLength={300}
      hint={t('playerSettings.userAgentHint')} error={valid ? undefined : t('playerSettings.userAgentInvalid')}
      onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (valid) playerPrefs.update({ userAgent: draft.trim() }); }} />
  );
}

function HeadersField({ value }: { value: Record<string, string> }) {
  const t = useT();
  const [draft, setDraft] = useState(() => headersToLines(value));
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(headersToLines(value)), [value]);
  const apply = () => {
    const parsed = parseHeaderLines(draft);
    setSaved(false);
    if (parsed.error) {
      const e = parsed.error;
      setError(e.reason === 'tooMany' ? t('playerSettings.headerError.tooMany', { max: MAX_HEADERS }) : t(`playerSettings.headerError.${e.reason}` as MessageKey, { line: e.line }));
      return;
    }
    setError(undefined);
    playerPrefs.update({ headers: parsed.headers });
    setSaved(true);
  };
  return (
    <div className="player-settings__headers">
      <TextArea label={t('playerSettings.headers')} rows={4} value={draft} placeholder="X-Example: value"
        hint={t('playerSettings.headersHint', { max: MAX_HEADERS })} aria-invalid={!!error || undefined}
        onChange={(e) => { setDraft(e.target.value); setSaved(false); }} />
      {error && <p className="nx-field__error" role="alert">{error}</p>}
      <div className="row player-settings__apply">
        <Button variant="secondary" onClick={apply}>{t('playerSettings.apply')}</Button>
        {saved && <span className="nx-caption nx-muted" role="status">{t('playerSettings.saved')}</span>}
      </div>
    </div>
  );
}

function LanguageField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const valid = isValidLanguage(draft.trim());
  return (
    <TextField label={label} value={draft} maxLength={12} placeholder="pt" hint={t('playerSettings.languageHint')}
      error={valid ? undefined : t('playerSettings.languageInvalid')}
      onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (valid) onSave(draft.trim()); }} />
  );
}
