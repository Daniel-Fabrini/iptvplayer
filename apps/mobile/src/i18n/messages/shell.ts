import type { Msg } from '../core';

/** App shell (Module 0): header tabs, header actions, the Sports placeholder. */
export const en = {
  'shell.forYou': 'For you',
  'shell.live': 'Live',
  'shell.movies': 'Movies',
  'shell.series': 'Series',
  'shell.guide': 'Guide',
  'shell.sports': 'Sports',
  'shell.search': 'Open search',
  'shell.profile': 'Profile: {name}',
  'shell.clock': 'Time and date',
  'sports.title': 'Sports',
  'sports.soonBadge': 'Coming soon',
  'sports.soonTitle': 'Sports is on its way',
  'sports.soonText': 'Fixtures, live matches and results will come from your list’s TV guide. Until then, sports channels are in Live.',
  'sports.openLive': 'Open live channels',
} satisfies Record<string, Msg>;

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'shell.forYou': 'Para si',
  'shell.live': 'Em direto',
  'shell.movies': 'Filmes',
  'shell.series': 'Séries',
  'shell.guide': 'Guia',
  'shell.sports': 'Desporto',
  'shell.search': 'Abrir pesquisa',
  'shell.profile': 'Perfil: {name}',
  'shell.clock': 'Hora e data',
  'sports.title': 'Desporto',
  'sports.soonBadge': 'Em breve',
  'sports.soonTitle': 'O Desporto está a caminho',
  'sports.soonText': 'Calendário, jogos em direto e resultados vão chegar a partir do guia de TV da sua lista. Até lá, os canais de desporto estão em Em direto.',
  'sports.openLive': 'Abrir canais em direto',
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'shell.forYou': 'Para você',
  'shell.live': 'Ao vivo',
  'shell.sports': 'Esportes',
  'shell.search': 'Abrir busca',
  'sports.title': 'Esportes',
  'sports.soonTitle': 'Esportes estão a caminho',
  'sports.soonText': 'Calendário, jogos ao vivo e resultados vão chegar a partir do guia de TV da sua lista. Até lá, os canais de esportes estão em Ao vivo.',
  'sports.openLive': 'Abrir canais ao vivo',
};

export const es: Record<Keys, Msg> = {
  'shell.forYou': 'Para ti',
  'shell.live': 'En vivo',
  'shell.movies': 'Películas',
  'shell.series': 'Series',
  'shell.guide': 'Guía',
  'shell.sports': 'Deportes',
  'shell.search': 'Abrir búsqueda',
  'shell.profile': 'Perfil: {name}',
  'shell.clock': 'Hora y fecha',
  'sports.title': 'Deportes',
  'sports.soonBadge': 'Próximamente',
  'sports.soonTitle': 'Deportes está en camino',
  'sports.soonText': 'El calendario, los partidos en vivo y los resultados llegarán desde la guía de TV de tu lista. Mientras tanto, los canales de deportes están en En vivo.',
  'sports.openLive': 'Abrir canales en vivo',
};
