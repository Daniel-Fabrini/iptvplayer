import { useNavigate } from 'react-router-dom';
import { AppBar, Button, Icon, IconButton, StateView } from '@nexus/ui';
import { useSources } from '../sources/useSources';
import { statusLabel, typeLabel } from '../sources/text';
import { useT, type MessageKey } from '../i18n';

/**
 * Settings entry points for per-source tools ("Test my list", "Manage channels"): pick a source, then
 * go to /sources/:id/<tool>. With a single eligible source, it is still listed (one tap, no surprise).
 */
export function SourcePicker({ tool, title, prompt, includeDemo }: { tool: 'diagnostics' | 'manage'; title: MessageKey; prompt: MessageKey; includeDemo: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const { sources } = useSources();
  const list = (sources ?? []).filter((s) => includeDemo || s.type !== 'demo');
  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />} title={<h1 className="nx-title1">{t(title)}</h1>} />
      </div>
      {!sources ? <StateView kind="loading" /> : list.length === 0 ? (
        <StateView kind="empty" title={t('sources.empty')} message={t('sources.emptyHint')}
          action={<Button icon="plus" onClick={() => navigate('/sources/new')}>{t('sources.add')}</Button>} />
      ) : (
        <section className="settings-section">
          <p className="inline-note">{t(prompt)}</p>
          {list.map((s) => (
            <button key={s.id} type="button" className="settings-link" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}/${tool}`)}>
              <Icon name="server" size={22} />
              <span className="settings-link__text"><strong>{s.name}</strong><span className="nx-caption nx-muted">{typeLabel(s, t)} · {statusLabel(s, t)}</span></span>
              <Icon name="chevronRight" size={18} />
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
