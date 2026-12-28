import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { catchupInfo, type Channel, type Programme } from '@nexus/core';
import { Button, Sheet, Spinner, StateView } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { useNow } from '../layout/common';
import { useT } from '../i18n';
import { useParental } from '../state/parentalPin';
import { setPlaybackList } from '../state/liveContext';
import { GuideGrid } from './live/GuideGrid';
import { ProgrammeDetails } from './live/ProgrammeDetails';

/**
 * TV guide as its own screen (header tab "Guide"): the existing multi-channel grid (screens/live/GuideGrid),
 * full screen under the app header, over every channel the active profile may see. Live TV keeps its own
 * guide sheet for the list it is filtering.
 */
export function Guide() {
  const t = useT();
  const navigate = useNavigate();
  const channels = useChannels();
  const epg = useEpg();
  const par = useParental();
  const now = useNow();
  const [details, setDetails] = useState<{ programme: Programme; channel: Channel; isNext?: boolean } | null>(null);
  const visible = useMemo(() => (channels.data ?? []).filter((c) => !par.hidden(c)), [channels.data, par]);
  const guideLoading = epg.status === 'loading';
  const play = (c: Channel) => {
    setPlaybackList({ keys: visible.map((x) => x.key), label: t('live.allChannels') });
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };
  const earliest = now - Math.min(7, visible.reduce((m, c) => Math.max(m, catchupInfo(c)?.days ?? 0), 0)) * 86_400_000 - 2 * 3_600_000;

  let body;
  if (channels.status === 'error' && !channels.data) body = <StateView kind="error" title={t('live.loadError')} message={channels.error.message} onRetry={channels.retry} />;
  else if (!channels.data || (!epg.data && guideLoading)) body = <div className="screen--guide__center"><Spinner size={36} label={t('live.loadingProgrammeGuide')} /></div>;
  else if (visible.length === 0) {
    body = <StateView kind="empty" icon="guide" title={t('live.noChannels')} message={t('live.noChannelsHint')}
      action={<Button icon="plus" onClick={() => navigate('/sources/new')}>{t('live.addSource')}</Button>} />;
  } else if (!epg.data || epg.data.size === 0) {
    body = guideLoading ? <div className="screen--guide__center"><Spinner size={36} label={t('live.guideUpdating')} /></div>
      : <StateView kind="empty" icon="guide" title={t('live.guideUnavailable')} message={t('live.guideUnavailableHint')} />;
  } else {
    body = <GuideGrid channels={visible} epg={epg.data} now={now} earliest={earliest} onPlay={play}
      onProgramme={(programme, channel) => setDetails({ programme, channel, isNext: epg.data?.nowNext(channel.epgId, now).next?.start === programme.start })} />;
  }

  return (
    <div className="screen screen--guide">
      <h1 className="nx-visually-hidden">{t('live.tvGuide')}</h1>
      {body}
      <Sheet open={!!details} title={details?.programme.title ?? t('live.programmeDetails')} closeLabel={t('common.close')} onClose={() => setDetails(null)}>
        {details && (
          <ProgrammeDetails programme={details.programme} channel={details.channel} now={now} isNext={details.isNext}
            onWatch={() => { setDetails(null); play(details.channel); }}
            onReplay={() => { setDetails(null); navigate(`/player/catchup/${encodeURIComponent(details.channel.key)}?start=${details.programme.start}&stop=${details.programme.stop}`); }} />
        )}
      </Sheet>
    </div>
  );
}
