import { useNavigate } from 'react-router-dom';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { WelcomePanel } from '../layout/LibraryStates';

/** First run (no list of the viewer's own): welcome and the ways to add one. */
export function Welcome() {
  const navigate = useNavigate();
  const { sources } = useSources();
  const demoOn = !!sources?.some((s) => s.id === DEMO_SOURCE_ID && s.enabled);
  return <div className="screen screen--welcome"><WelcomePanel demo={demoOn ? () => navigate('/home') : undefined} /></div>;
}
