import { useT } from '../i18n';
import { VodLibrary } from './VodLibrary';

/** Series tab: organised by series; the detail sheet holds seasons and episodes (loaded on demand). */
export function Series() {
  const t = useT();
  return <VodLibrary kind="series" title={t('nav.series')} />;
}
