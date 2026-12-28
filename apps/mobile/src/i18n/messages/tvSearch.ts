import type { Msg } from '../core';

/** TV search: on-screen keyboard on the left, live results on the right. */
export const en = {
  'tvsearch.space': 'Space',
  'tvsearch.delete': 'Delete',
  'tvsearch.clear': 'Clear',
  'tvsearch.accents': 'Accents',
  'tvsearch.keyboard': 'Keyboard',
  'tvsearch.results': 'Results',
  'tvsearch.typeToSearch': 'Type to search',
  'tvsearch.picks': 'Suggestions',
  'tvsearch.none': 'Nothing found for “{query}”',
  'tvsearch.noneHint': 'Try fewer letters or another word.',
  'tvsearch.count': { one: '{count} result', other: '{count} results' },
} satisfies Record<string, Msg>;

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'tvsearch.space': 'Espaço',
  'tvsearch.delete': 'Apagar',
  'tvsearch.clear': 'Limpar',
  'tvsearch.accents': 'Acentos',
  'tvsearch.keyboard': 'Teclado',
  'tvsearch.results': 'Resultados',
  'tvsearch.typeToSearch': 'Escreva para pesquisar',
  'tvsearch.picks': 'Sugestões',
  'tvsearch.none': 'Nada encontrado para “{query}”',
  'tvsearch.noneHint': 'Experimente menos letras ou outra palavra.',
  'tvsearch.count': { one: '{count} resultado', other: '{count} resultados' },
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'tvsearch.typeToSearch': 'Digite para pesquisar',
  'tvsearch.noneHint': 'Tente menos letras ou outra palavra.',
};

export const es: Record<Keys, Msg> = {
  'tvsearch.space': 'Espacio',
  'tvsearch.delete': 'Borrar',
  'tvsearch.clear': 'Limpiar',
  'tvsearch.accents': 'Acentos',
  'tvsearch.keyboard': 'Teclado',
  'tvsearch.results': 'Resultados',
  'tvsearch.typeToSearch': 'Escribe para buscar',
  'tvsearch.picks': 'Sugerencias',
  'tvsearch.none': 'No se encontró nada para “{query}”',
  'tvsearch.noneHint': 'Prueba con menos letras u otra palabra.',
  'tvsearch.count': { one: '{count} resultado', other: '{count} resultados' },
};
