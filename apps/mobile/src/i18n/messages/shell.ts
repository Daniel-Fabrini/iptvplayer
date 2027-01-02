import type { Msg } from '../core';

/** App shell (Module 0): header tabs, header actions, the Sports tab title. */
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
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'shell.forYou': 'Para você',
  'shell.live': 'Ao vivo',
  'shell.sports': 'Esportes',
  'shell.search': 'Abrir busca',
  'sports.title': 'Esportes',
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
};
