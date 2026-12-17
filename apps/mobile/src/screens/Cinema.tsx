import { Navigate, useSearchParams } from 'react-router-dom';
import { useT } from '../i18n';
import { VodLibrary } from './VodLibrary';

/** Cinema tab: movies. Series have their own tab (/series); old `?tab=series` links are forwarded there. */
export function Cinema() {
  const t = useT();
  const [params] = useSearchParams();
  if (params.get('tab') === 'series') {
    const item = params.get('item');
    return <Navigate to={item ? `/series?item=${encodeURIComponent(item)}` : '/series'} replace />;
  }
  return <VodLibrary kind="movie" title={t('nav.cinema')} />;
}
