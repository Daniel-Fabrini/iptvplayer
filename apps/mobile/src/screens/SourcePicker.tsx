import { useNavigate } from 'react-router-dom';
import { Button } from '@nexus/ui';
import { useSources } from '../sources/useSources';
import { statusLabel, typeLabel } from '../sources/text';
import { useT, type MessageKey } from '../i18n';
import { SettingsPage, SettingsRow, SettingsSection, SettingsState } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';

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
    <SettingsPage title={t(title)} onBack={() => navigate(-1)} width="narrow">
      {!sources ? <SettingsState kind="loading" /> : list.length === 0 ? (
        <SettingsState kind="empty" icon="server" title={t('sources.empty')} message={t('sources.emptyHint')}
          action={<Button icon="plus" onClick={() => navigate('/sources/new')}>{t('sources.add')}</Button>} />
      ) : (
        <SettingsSection title={t('sources.title')} description={t(prompt)}>
          {list.map((s) => (
            <SettingsRow key={s.id} icon={s.type === 'demo' ? 'sparkle' : 'server'} label={maskCredentials(s.name)} description={`${typeLabel(s, t)} · ${statusLabel(s, t)}`}
              onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}/${tool}`)} />
          ))}
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
