import { useMemo } from 'react';
import type { MediaItem, MediaVersion } from '@nexus/core';
import { useLocale, useT } from '../../i18n';
import { useLibrary } from '../../state/library';
import { useVersionChoices, versionChoices } from '../../state/versionChoice';
import { activeVersion, versionLabels } from '../titleVersions';

/**
 * The version a title opens and plays in, following the viewer's choice, history and language (titleVersions
 * `activeVersion`); undefined for a title without versions. Re-renders when any of them changes.
 */
export function useActiveVersion(m: MediaItem): MediaVersion | undefined {
  const choices = useVersionChoices();
  const lib = useLibrary();
  const locale = useLocale();
  return activeVersion(m, { choices, lib, locale });
}

/** Remembers the version chosen for a title (per profile; memory only while incognito). */
export const chooseVersion = (m: MediaItem, v: MediaVersion) => versionChoices.remember(m.versionKey, v);

/**
 * "Versão" on a title's page (Movies and Series): the language versions the provider lists for the title (Dublado ·
 * Legendado · Dual áudio · Original · Nacional…), the one Play uses selected. One button per version, in a row that
 * wraps: a tap on a phone, OK with the remote on TV (Up from Play reaches the row; Left / Right move along it).
 * Choosing one is remembered per title by the page (state/versionChoice.ts). Not drawn for a title with one version.
 */
export function VersionPicker({ versions, active, onPick }: { versions: readonly MediaVersion[]; active: MediaVersion | undefined; onPick: (v: MediaVersion) => void }) {
  const t = useT();
  const labels = useMemo(() => versionLabels(versions, t), [versions, t]);
  if (versions.length < 2) return null;
  const label = t('movies.version');
  return (
    <div className="movie-versions" role="radiogroup" aria-label={label} data-nav-section="">
      <span className="movie-versions__label" aria-hidden="true">{label}</span>
      <div className="movie-versions__list">
        {versions.map((v, i) => {
          const on = v === active;
          return (
            <button key={v.item.id} type="button" role="radio" aria-checked={on} className={`movie-version${on ? ' is-selected' : ''}`}
              data-version={v.lang} data-restore-key={`version:${v.item.id}`} onClick={() => { if (!on) onPick(v); }}>
              {labels[i]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
