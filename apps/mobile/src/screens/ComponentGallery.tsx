import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { tokens } from '@nexus/design-tokens';
import {
  AppBar, Badge, Button, Chip, ChipRow, ChannelRow, IconButton, Monogram, OptionList, PosterCard, ProgressBar,
  SearchField, SectionHeader, SegmentedControl, Skeleton, Spinner, StateView, Wordmark, Icon, type IconName,
} from '@nexus/ui';

const ICONS: IconName[] = ['home', 'live', 'cinema', 'search', 'play', 'pause', 'back', 'star', 'settings', 'rewind', 'forward', 'prev', 'next', 'subtitles', 'audio', 'aspect', 'quality', 'fullscreen', 'sparkle', 'refresh', 'alert', 'user'];

/** Living reference of the @nexus/ui component library and tokens, for design review. */
export function ComponentGallery() {
  const navigate = useNavigate();
  const [seg, setSeg] = useState<'a' | 'b'>('a');
  const [chip, setChip] = useState('All');
  const [opt, setOpt] = useState(-1);
  const [q, setQ] = useState('');
  return (
    <div className="screen gallery">
      <AppBar leading={<IconButton icon="back" label="Back" onClick={() => navigate(-1)} />} title={<h1 className="nx-title2">Component library</h1>} />
      <div className="pad stack-lg">
        <section>
          <SectionHeader overline="Tokens" title="Brand palette" />
          <div className="swatches">
            {Object.entries(tokens.color.brand).map(([name, hex]) => (
              <div key={name} className="swatch"><span style={{ background: hex }} /><strong>{name}</strong><code>{hex}</code></div>
            ))}
          </div>
        </section>
        <section className="stack-sm">
          <SectionHeader overline="Tokens" title="Typography" />
          <p className="nx-display">Display · Manrope</p>
          <p className="nx-title1">Title 1 · Manrope</p>
          <p className="nx-title2">Title 2 · Manrope</p>
          <p className="nx-title3">Title 3 · Manrope</p>
          <p className="nx-body">Body · Inter — The quick brown fox jumps over the lazy dog.</p>
          <p className="nx-caption">Caption · Inter</p>
          <p className="nx-overline">Overline · Manrope</p>
        </section>
        <section className="stack-sm">
          <SectionHeader overline="Brand" title="Monogram & wordmark" />
          <div className="row"><Monogram size={72} /><Wordmark size={20} /><Badge tone="demo">Placeholder vector</Badge></div>
        </section>
        <section className="stack-sm">
          <SectionHeader overline="Actions" title="Buttons" />
          <div className="row wrap"><Button icon="play">Primary</Button><Button variant="secondary" icon="star">Secondary</Button><Button variant="ghost">Ghost</Button><Button loading>Loading</Button><Button disabled>Disabled</Button></div>
          <div className="row"><IconButton icon="settings" label="Settings" /><IconButton icon="star" label="Favourite" active /><IconButton icon="play" label="Play" variant="glass" size="lg" /></div>
        </section>
        <section className="stack-sm">
          <SectionHeader overline="Status" title="Badges & progress" />
          <div className="row wrap"><Badge tone="live">Live</Badge><Badge tone="gold">Premium</Badge><Badge>HD</Badge><Badge tone="demo">Demo data</Badge></div>
          <ProgressBar value={0.42} label="Example progress" />
          <div className="row"><Spinner /><Skeleton width={120} height={16} /></div>
        </section>
        <section className="stack-sm">
          <SectionHeader overline="Inputs" title="Search, chips, segmented" />
          <SearchField placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} aria-label="Search example" />
          <ChipRow label="Example chips">{['All', 'News', 'Sports', 'Cinema', 'Kids'].map((c) => <Chip key={c} selected={c === chip} onClick={() => setChip(c)}>{c}</Chip>)}</ChipRow>
          <SegmentedControl label="Example" value={seg} onChange={setSeg} options={[{ value: 'a', label: 'Movies' }, { value: 'b', label: 'Series' }]} />
          <OptionList label="Example options" value={opt} onChange={setOpt} options={[{ value: -1, label: 'Auto' }, { value: 0, label: '1080p', detail: '6.0 Mbps' }, { value: 1, label: '720p', detail: '3.2 Mbps' }]} />
        </section>
        <section className="stack-sm">
          <SectionHeader overline="Content" title="Cards & rows" />
          <div className="row"><PosterCard id="gallery-1" title="The Gilded Hour" meta="2025 · Drama" progress={0.3} /><PosterCard id="gallery-2" title="Obsidian Coast" meta="2024 · Thriller" /></div>
          <PosterCard id="gallery-3" shape="landscape" title="Aurora News" meta="World Briefing" badge={<Badge tone="live">Live</Badge>} progress={0.6} />
          <ChannelRow number={1} name="Aurora News" nowTitle="World Briefing" timeRange="20:00–21:00" progress={0.4} nextTitle="21:00 Night Edition" favorite onToggleFavorite={() => {}} />
        </section>
        <section className="stack-sm">
          <SectionHeader overline="States" title="Loading · empty · error" />
          <StateView kind="loading" compact title="Loading" />
          <StateView kind="empty" compact title="No favourites yet" message="Tap the star to add one." />
          <StateView kind="error" compact title="Couldn't load" message="The source did not respond." onRetry={() => {}} />
        </section>
        <section>
          <SectionHeader overline="Icons" title="Icon set" />
          <div className="icon-grid">{ICONS.map((n) => <span key={n} title={n}><Icon name={n} /><small>{n}</small></span>)}</div>
        </section>
      </div>
    </div>
  );
}
