import type { Msg } from '../core';

/** Custom order of the category rail / chips (Live, Cinema, Series). */
export const en = {
  'catOrder.title': 'Organise categories',
  'catOrder.toTop': 'Move to top',
  'catOrder.up': 'Move up',
  'catOrder.down': 'Move down',
  'catOrder.organize': 'Move with ↑ ↓ (OK to finish)',
  'catOrder.reset': 'Restore original order',
  'catOrder.hint': '↑ ↓ move · OK done',
};

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'catOrder.title': 'Organizar categorias',
  'catOrder.toTop': 'Mover para o topo',
  'catOrder.up': 'Subir',
  'catOrder.down': 'Descer',
  'catOrder.organize': 'Mover com ↑ ↓ (OK para concluir)',
  'catOrder.reset': 'Repor ordem original',
  'catOrder.hint': '↑ ↓ mover · OK concluir',
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'catOrder.reset': 'Restaurar ordem original',
};

export const es: Record<Keys, Msg> = {
  'catOrder.title': 'Organizar categorías',
  'catOrder.toTop': 'Mover al principio',
  'catOrder.up': 'Subir',
  'catOrder.down': 'Bajar',
  'catOrder.organize': 'Mover con ↑ ↓ (OK para terminar)',
  'catOrder.reset': 'Restablecer orden original',
  'catOrder.hint': '↑ ↓ mover · OK terminar',
};
