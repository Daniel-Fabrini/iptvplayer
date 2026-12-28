import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { tokens } from '@nexus/design-tokens';
import {
  Avatar, Badge, Button, Chip, ChipRow, ChannelRow, Icon, IconButton, Monogram, OptionList, PillNav, PosterCard, ProgressBar,
  SearchField, SegmentedControl, Skeleton, Spinner, StateView, Switch, Wordmark, type IconName, type TabItem,
} from '@nexus/ui';
import './gallery.css';

const ICONS: IconName[] = ['home', 'live', 'cinema', 'grid', 'guide', 'sports', 'search', 'settings', 'user', 'play', 'pause', 'back', 'chevronRight', 'star', 'bell', 'filter', 'server', 'rewind', 'forward', 'prev', 'next', 'subtitles', 'audio', 'quality', 'fullscreen', 'lock', 'refresh', 'sparkle', 'alert', 'check', 'plus', 'close'];

const s = tokens.color.semantic;
const SWATCHES: { group: string; items: [string, string, string][] }[] = [
  { group: 'Superfícies', items: [['Obsidian', 'semantic.background', s.background], ['Carbon', 'semantic.surface', s.surface], ['Elevada', 'semantic.surfaceRaised', s.surfaceRaised], ['Elevada +', 'semantic.surfaceHigh', s.surfaceHigh]] },
  { group: 'Texto', items: [['Ivory', 'semantic.textPrimary', s.textPrimary], ['Secundário', 'semantic.textSecondary', s.textSecondary], ['Terciário', 'semantic.textTertiary', s.textTertiary]] },
  { group: 'Acento', items: [['Champagne', 'semantic.accent', s.accent], ['Antique', 'semantic.accentPressed', s.accentPressed], ['Selecionado', 'semantic.selected', s.selected]] },
  { group: 'Funcional', items: [['Direto', 'functional.live', tokens.color.functional.live], ['Erro', 'functional.danger', tokens.color.functional.danger], ['Sucesso', 'functional.success', tokens.color.functional.success]] },
];

const TYPE: [string, string, string][] = [
  ['nx-display', 'Display', 'O filme da noite'],
  ['nx-title1', 'Title 1', 'Continuar a ver'],
  ['nx-title2', 'Title 2', 'Canais favoritos'],
  ['nx-title3', 'Title 3', 'Mock Aurora Drama'],
  ['nx-body', 'Body', 'Um drama luminoso sobre uma família à beira-mar.'],
  ['nx-label', 'Label', 'Reproduzir · Ver tudo'],
  ['nx-caption', 'Caption', '2024 · Drama · 1 h 52 min'],
  ['nx-overline', 'Overline', 'Da sua biblioteca'],
];

const NAV: TabItem[] = [
  { key: 'home', label: 'Para si', icon: 'home', href: '#/components' },
  { key: 'live', label: 'Em direto', icon: 'live', href: '#/components' },
  { key: 'cinema', label: 'Filmes', icon: 'cinema', href: '#/components' },
  { key: 'series', label: 'Séries', icon: 'grid', href: '#/components' },
  { key: 'guide', label: 'Guia', icon: 'guide', href: '#/components', iconOnly: true },
  { key: 'sports', label: 'Desporto', icon: 'sports', href: '#/components', iconOnly: true },
];

function Section({ overline, title, children, wide }: { overline: string; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={`ds-card${wide ? ' ds-card--wide' : ''}`}>
      <p className="nx-overline">{overline}</p>
      <h2 className="nx-title2">{title}</h2>
      <div className="ds-card__body">{children}</div>
    </section>
  );
}

/**
 * Design-system sheet (development builds only, #/components): tokens and components of Module 0 on one page,
 * for design review. Focus states are shown statically (`is-demo-focus`, the same ring and scale as on TV).
 */
export function ComponentGallery() {
  const navigate = useNavigate();
  const [seg, setSeg] = useState<'a' | 'b'>('a');
  const [chip, setChip] = useState('Todos');
  const [opt, setOpt] = useState(-1);
  const [q, setQ] = useState('');
  const [on, setOn] = useState(true);
  return (
    <div className="ds">
      <header className="ds-head">
        <div className="ds-head__brand"><Monogram size={44} /><Wordmark size={18} /></div>
        <div>
          <p className="nx-overline">PIPO · Módulo 0</p>
          <h1 className="nx-title1">Design system e app shell</h1>
        </div>
        <IconButton icon="back" label="Voltar" onClick={() => navigate(-1)} className="ds-head__back" />
      </header>

      <div className="ds-grid">
        <Section overline="Tokens" title="Cores" wide>
          <div className="ds-swatches">
            {SWATCHES.map((g) => (
              <div key={g.group} className="ds-swatch-group">
                <p className="nx-caption nx-muted">{g.group}</p>
                {g.items.map(([name, token, hex]) => (
                  <div key={token} className="ds-swatch"><span style={{ background: hex }} /><strong>{name}</strong><code>{hex}</code><small>{token}</small></div>
                ))}
              </div>
            ))}
            <div className="ds-swatch-group">
              <p className="nx-caption nx-muted">Ação principal</p>
              <div className="ds-swatch"><span style={{ background: 'var(--nx-gold-gradient)' }} /><strong>Gold gradient</strong><code>#E4C886 → #C3A05A</code><small>--nx-gold-gradient</small></div>
              <div className="ds-swatch"><span className="ds-swatch__ring" /><strong>Anel de foco</strong><code>Ivory 3px · 1.04</code><small>semantic.focusRing</small></div>
            </div>
          </div>
        </Section>

        <Section overline="Tokens" title="Tipografia · Inter">
          <div className="ds-type">
            {TYPE.map(([cls, name, sample]) => (
              <div key={cls} className="ds-type__row"><small className="nx-caption nx-muted">{name}</small><p className={cls}>{sample}</p></div>
            ))}
            <div className="ds-type__row"><small className="nx-caption nx-muted">Tabular</small><p className="nx-title3 nx-tabular">12:14 · 21:00–22:30 · 1 080</p></div>
          </div>
        </Section>

        <Section overline="Tokens" title="Raios, espaço e sombras">
          <div className="ds-radii">
            {(['sm', 'md', 'lg', 'xl', 'pill'] as const).map((r) => (
              <div key={r} className="ds-radius"><span style={{ borderRadius: tokens.radius[r] }} /><small className="nx-caption nx-muted">{r} · {tokens.radius[r] === 999 ? 'pill' : `${tokens.radius[r]}`}</small></div>
            ))}
          </div>
          <div className="ds-space">
            {Object.entries(tokens.space).map(([k, v]) => <div key={k} className="ds-space__row"><small className="nx-caption nx-muted">{k}</small><span style={{ width: v * 3 }} /><small className="nx-caption nx-tabular">{v}</small></div>)}
          </div>
          <div className="ds-shadows">
            {(['sm', 'md', 'lg'] as const).map((k) => <div key={k} style={{ boxShadow: tokens.shadow[k] }}><small className="nx-caption">{k}</small></div>)}
          </div>
        </Section>

        <Section overline="Componentes" title="Botões e estados">
          <div className="ds-states">
            <span className="nx-caption nx-muted" /><span className="nx-caption nx-muted">Repouso</span><span className="nx-caption nx-muted">Foco (TV)</span><span className="nx-caption nx-muted">Desativado</span><span className="nx-caption nx-muted">A carregar</span>
            <span className="nx-caption nx-muted">Principal</span><Button icon="play">Reproduzir</Button><Button icon="play" className="is-demo-focus">Reproduzir</Button><Button icon="play" disabled>Reproduzir</Button><Button loading>Reproduzir</Button>
            <span className="nx-caption nx-muted">Secundário</span><Button variant="secondary" icon="star">Favorito</Button><Button variant="secondary" icon="star" className="is-demo-focus">Favorito</Button><Button variant="secondary" icon="star" disabled>Favorito</Button><Button variant="secondary" loading>Favorito</Button>
            <span className="nx-caption nx-muted">Discreto</span><Button variant="ghost">Ver tudo</Button><Button variant="ghost" className="is-demo-focus">Ver tudo</Button><Button variant="ghost" disabled>Ver tudo</Button><span />
            <span className="nx-caption nx-muted">Ícone</span><span className="row"><IconButton icon="search" label="Pesquisar" /><IconButton icon="star" label="Favorito" active /></span><span className="row"><IconButton icon="search" label="Pesquisar (foco)" className="is-demo-focus" /></span><IconButton icon="search" label="Pesquisar (desativado)" disabled /><span />
          </div>
        </Section>

        <Section overline="Componentes" title="Badges e progresso">
          <div className="row wrap"><Badge tone="live">Em direto</Badge><Badge tone="gold">Premium</Badge><Badge>4K</Badge><Badge tone="demo">Dados de demonstração</Badge></div>
          <div className="ds-progress"><small className="nx-caption nx-muted">A ver (Champagne)</small><ProgressBar value={0.42} label="Progresso" /></div>
          <div className="ds-progress"><small className="nx-caption nx-muted">Em direto agora (vermelho discreto)</small><ProgressBar value={0.68} label="Programa" tone="live" /></div>
          <ChannelRow number={1} name="Aurora News" nowTitle="World Briefing" timeRange="20:00–21:00" progress={0.4} nextTitle="21:00 Night Edition" favorite onToggleFavorite={() => {}} />
        </Section>

        <Section overline="App shell" title="Cabeçalho (TV) e navegação" wide>
          <div className="ds-header">
            <div className="ds-header__start"><Monogram size={30} /><span className="ds-clock nx-tabular"><b>12:14</b><i>·</i>dom., 28 dez</span></div>
            <PillNav items={NAV} activeKey="home" label="Exemplo de navegação" />
            <div className="ds-header__end">
              <span className="ds-action"><Icon name="search" size={22} /></span>
              <span className="ds-action"><Icon name="settings" size={22} /></span>
              <Avatar name="Daniel" size={34} ring />
            </div>
          </div>
          <div className="ds-row">
            <div className="ds-col"><small className="nx-caption nx-muted">Selecionado = preenchido Ivory · foco = anel Ivory + 1.04</small>
              <PillNav items={NAV.slice(0, 4)} activeKey="live" label="Exemplo com foco" className="ds-pill-focus" />
            </div>
            <div className="ds-col"><small className="nx-caption nx-muted">Telemóvel: barra inferior</small>
              <div className="ds-tabbar">
                {(['home', 'live', 'cinema', 'grid', 'settings'] as IconName[]).map((icon, i) => (
                  <span key={icon} className={`nx-tabbar__item${i === 0 ? ' is-active' : ''}`}><span className="nx-tabbar__icon"><Icon name={icon} size={22} /></span><span>{['Para si', 'Em direto', 'Filmes', 'Séries', 'Definições'][i]}</span></span>
                ))}
              </div>
            </div>
            <div className="ds-col"><small className="nx-caption nx-muted">Avatar · perfil ativo · foco</small>
              <div className="row"><Avatar name="Daniel" size={44} /><Avatar name="Inês" size={44} ring /><span className="ds-avatar-focus"><Avatar name="Rui" size={44} ring /></span></div>
            </div>
          </div>
        </Section>

        <Section overline="Componentes" title="Cartões" wide>
          <div className="ds-cards">
            <div className="ds-col"><small className="nx-caption nx-muted">Poster · repouso</small><PosterCard id="ds-1" title="The Gilded Hour" meta="2025 · Drama" progress={0.35} /></div>
            <div className="ds-col"><small className="nx-caption nx-muted">Poster · foco</small><div className="is-demo-focus-wrap"><PosterCard id="ds-2" title="Obsidian Coast" meta="2024 · Thriller" /></div></div>
            <div className="ds-col"><small className="nx-caption nx-muted">Paisagem · em direto</small><PosterCard id="ds-3" shape="landscape" title="Aurora News" meta="World Briefing" badge={<Badge tone="live">Em direto</Badge>} progress={0.6} progressTone="live" /></div>
            <div className="ds-col"><small className="nx-caption nx-muted">Paisagem · foco</small><div className="is-demo-focus-wrap"><PosterCard id="ds-4" shape="landscape" title="Meridian Sport" meta="Match Night" /></div></div>
            <div className="ds-col"><small className="nx-caption nx-muted">Redondo (pessoas)</small><PosterCard id="ds-5" shape="round" title="Ana Moreira" meta="Elenco" /></div>
          </div>
        </Section>

        

        <Section overline="Componentes" title="Entradas">
          <SearchField placeholder="Pesquisar" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} aria-label="Pesquisar (exemplo)" />
          <ChipRow label="Chips de exemplo">{['Todos', 'Notícias', 'Desporto', 'Filmes', 'Infantil'].map((c) => <Chip key={c} selected={c === chip} onClick={() => setChip(c)}>{c}</Chip>)}</ChipRow>
          <SegmentedControl label="Exemplo" value={seg} onChange={setSeg} options={[{ value: 'a', label: 'Filmes' }, { value: 'b', label: 'Séries' }]} />
          <div className="row"><Switch checked={on} onChange={setOn} label="Pré-visualização" /><span className="nx-body">Pré-visualização de canais</span></div>
          <OptionList label="Opções de exemplo" value={opt} onChange={setOpt} options={[{ value: -1, label: 'Automático' }, { value: 0, label: '1080p', detail: '6,0 Mbps' }]} />
        </Section>

        <Section overline="Estados" title="A carregar · vazio · erro">
          <div className="ds-row">
            <div className="ds-col ds-skeletons"><small className="nx-caption nx-muted">Esqueleto</small><div className="row"><Skeleton width={96} height={144} /><Skeleton width={96} height={144} /><Skeleton width={96} height={144} /></div><Skeleton width="80%" height={14} /><Skeleton width="55%" height={12} /><div className="row"><Spinner /></div></div>
            <div className="ds-col"><StateView kind="empty" compact icon="star" title="Ainda sem favoritos" message="Toque na estrela de um canal para o ver aqui." /></div>
            <div className="ds-col"><StateView kind="error" compact title="Não foi possível carregar" message="A fonte não respondeu." onRetry={() => {}} /></div>
          </div>
        </Section>

        <Section overline="Ícones" title="Conjunto de ícones" wide>
          <div className="icon-grid">{ICONS.map((n) => <span key={n} title={n}><Icon name={n} /><small>{n}</small></span>)}</div>
        </Section>
      </div>
    </div>
  );
}
