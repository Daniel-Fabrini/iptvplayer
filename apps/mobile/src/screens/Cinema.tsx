import { Navigate, useSearchParams } from 'react-router-dom';
import { Movies } from './movies/Movies';

/** Cinema tab: movies (Module 3). Series have their own tab (/series); old `?tab=series` links are forwarded there. */
export function Cinema() {
  const [params] = useSearchParams();
  if (params.get('tab') === 'series') {
    const item = params.get('item');
    return <Navigate to={item ? `/series?item=${encodeURIComponent(item)}` : '/series'} replace />;
  }
  return <Movies />;
}
