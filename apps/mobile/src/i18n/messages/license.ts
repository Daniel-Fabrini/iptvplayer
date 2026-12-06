import type { Msg } from '../core';

/** Licence: closed test, free trial, Play purchase (state/license.ts, layout/License.tsx). */
export const en = {
  'license.section': 'Licence',
  'license.closedTitle': 'Closed test version — valid for {days} days',
  'license.closedShort': 'Closed test',
  'license.closedLeft': { one: '{count} day left', other: '{count} days left' },
  'license.closedEnded': 'The closed test period has ended. Update the app through Google Play.',
  'license.trialLeft': { one: 'Free trial: {count} day left · then {price} lifetime (one-time payment)', other: 'Free trial: {count} days left · then {price} lifetime (one-time payment)' },
  'license.expiredTitle': 'Your free trial has ended',
  'license.expiredBody': 'Unlock NEXUS for good for {price}, a one-time payment. No subscription.',
  'license.debugNoLock': 'Debug build: the app is never locked.',
  'license.buy': 'Buy · {price}',
  'license.restore': 'Restore purchase',
  'license.unavailable': 'Purchase available only in the Play Store version',
  'license.pending': 'Payment pending. NEXUS unlocks as soon as Google Play confirms it.',
  'license.connecting': 'Connecting to Google Play…',
  'license.error': 'Could not reach Google Play. Try “Restore purchase”.',
  'license.purchased': 'Lifetime licence active. Thank you!',
  'license.none': 'No licence information in this version (browser or development build).',
  'license.dismiss': 'Dismiss notice',
} satisfies Record<string, Msg>;

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'license.section': 'Licença',
  'license.closedTitle': 'Versão de teste fechado — válida por {days} dias',
  'license.closedShort': 'Teste fechado',
  'license.closedLeft': { one: 'Falta {count} dia', other: 'Faltam {count} dias' },
  'license.closedEnded': 'O período de teste fechado terminou. Atualize a aplicação pela Google Play.',
  'license.trialLeft': { one: 'Teste gratuito: {count} dia restante · depois {price} vitalício (pagamento único)', other: 'Teste gratuito: {count} dias restantes · depois {price} vitalício (pagamento único)' },
  'license.expiredTitle': 'O teste gratuito terminou',
  'license.expiredBody': 'Desbloqueie o NEXUS para sempre por {price}, pagamento único. Sem subscrição.',
  'license.debugNoLock': 'Versão de depuração: a aplicação nunca é bloqueada.',
  'license.buy': 'Comprar · {price}',
  'license.restore': 'Restaurar compra',
  'license.unavailable': 'Compra disponível apenas na versão da Play Store',
  'license.pending': 'Pagamento pendente. O NEXUS é desbloqueado assim que a Google Play o confirmar.',
  'license.connecting': 'A ligar à Google Play…',
  'license.error': 'Não foi possível contactar a Google Play. Tente “Restaurar compra”.',
  'license.purchased': 'Licença vitalícia ativa. Obrigado!',
  'license.none': 'Sem informação de licença nesta versão (navegador ou versão de desenvolvimento).',
  'license.dismiss': 'Fechar aviso',
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'license.closedShort': 'Teste fechado',
  'license.closedLeft': { one: '{count} dia restante', other: '{count} dias restantes' },
  'license.closedEnded': 'O período de teste fechado terminou. Atualize o app pela Google Play.',
  'license.expiredBody': 'Desbloqueie o NEXUS para sempre por {price}, pagamento único. Sem assinatura.',
  'license.debugNoLock': 'Build de depuração: o app nunca é bloqueado.',
  'license.connecting': 'Conectando ao Google Play…',
  'license.error': 'Não foi possível acessar o Google Play. Tente “Restaurar compra”.',
  'license.pending': 'Pagamento pendente. O NEXUS é desbloqueado assim que o Google Play confirmar.',
  'license.none': 'Sem informação de licença nesta versão (navegador ou build de desenvolvimento).',
};

export const es: Record<Keys, Msg> = {
  'license.section': 'Licencia',
  'license.closedTitle': 'Versión de prueba cerrada — válida por {days} días',
  'license.closedShort': 'Prueba cerrada',
  'license.closedLeft': { one: 'Queda {count} día', other: 'Quedan {count} días' },
  'license.closedEnded': 'El período de prueba cerrada terminó. Actualiza la app desde Google Play.',
  'license.trialLeft': { one: 'Prueba gratis: queda {count} día · luego {price} de por vida (pago único)', other: 'Prueba gratis: quedan {count} días · luego {price} de por vida (pago único)' },
  'license.expiredTitle': 'Tu prueba gratis terminó',
  'license.expiredBody': 'Desbloquea NEXUS para siempre por {price}, pago único. Sin suscripción.',
  'license.debugNoLock': 'Compilación de depuración: la app nunca se bloquea.',
  'license.buy': 'Comprar · {price}',
  'license.restore': 'Restaurar compra',
  'license.unavailable': 'Compra disponible solo en la versión de Play Store',
  'license.pending': 'Pago pendiente. NEXUS se desbloquea en cuanto Google Play lo confirme.',
  'license.connecting': 'Conectando con Google Play…',
  'license.error': 'No se pudo contactar con Google Play. Prueba “Restaurar compra”.',
  'license.purchased': 'Licencia de por vida activa. ¡Gracias!',
  'license.none': 'Sin información de licencia en esta versión (navegador o compilación de desarrollo).',
  'license.dismiss': 'Cerrar aviso',
};
