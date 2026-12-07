import type { Msg } from '../core';

/** Canonical channel categories (packages/core organize.ts CanonicalCategory). Key: `category.<id>`. */
export const en = {
  'category.news': 'News',
  'category.sports': 'Sports',
  'category.movies': 'Movies',
  'category.series': 'Series',
  'category.kids': 'Kids',
  'category.music': 'Music',
  'category.documentary': 'Documentaries',
  'category.entertainment': 'Entertainment',
  'category.lifestyle': 'Lifestyle',
  'category.religion': 'Religion',
  'category.adult': 'Adult',
  'category.general': 'General',
} satisfies Record<string, Msg>;

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'category.news': 'Notícias',
  'category.sports': 'Desporto',
  'category.movies': 'Filmes',
  'category.series': 'Séries',
  'category.kids': 'Infantil',
  'category.music': 'Música',
  'category.documentary': 'Documentários',
  'category.entertainment': 'Entretenimento',
  'category.lifestyle': 'Estilo de vida',
  'category.religion': 'Religião',
  'category.adult': 'Adultos',
  'category.general': 'Generalistas',
};

export const ptBR: Record<Keys, Msg> = { ...ptPT, 'category.sports': 'Esportes', 'category.general': 'Variedades' };

export const es: Record<Keys, Msg> = {
  'category.news': 'Noticias',
  'category.sports': 'Deportes',
  'category.movies': 'Películas',
  'category.series': 'Series',
  'category.kids': 'Infantil',
  'category.music': 'Música',
  'category.documentary': 'Documentales',
  'category.entertainment': 'Entretenimiento',
  'category.lifestyle': 'Estilo de vida',
  'category.religion': 'Religión',
  'category.adult': 'Adultos',
  'category.general': 'General',
};
