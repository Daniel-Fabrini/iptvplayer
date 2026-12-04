/** Phone page strings (pt-PT default; pt-BR, en, es by navigator.language). Kept tiny: no app i18n bundle. */
const ptPT = {
  title: 'NEXUS — Ligar a tua televisão',
  subtitle: 'Introduz os dados da tua lista IPTV. Enviaremos a configuração diretamente para a tua televisão.',
  connecting: 'A ligar à televisão…',
  connected: 'Ligado à televisão',
  codeLabel: 'Código de confirmação',
  codeHint: 'Confirma que a televisão mostra o mesmo código.',
  name: 'Nome da lista', type: 'Tipo', xtream: 'Xtream Codes', m3u: 'M3U URL',
  server: 'Servidor', serverHint: 'Ex.: http://fornecedor.exemplo:8080', username: 'Utilizador', password: 'Palavra-passe',
  show: 'Mostrar', hide: 'Ocultar', url: 'Endereço da lista M3U',
  required: 'Campo obrigatório.', badUrl: 'Introduz um endereço válido (http:// ou https://).', tooLong: 'Texto demasiado longo.',
  cancel: 'Cancelar', send: 'ENVIAR PARA A TELEVISÃO',
  confirmTitle: 'Confirmar envio', confirmText: 'O código {code} é o mesmo que aparece na televisão?', confirmYes: 'Sim, enviar', confirmNo: 'Não',
  sending: 'A enviar…', waitingTv: 'Confirma na televisão. A televisão está a validar a lista…',
  done: 'Configuração enviada. Podes regressar à televisão.',
  cancelled: 'Cancelado. Podes fechar esta página.',
  'result.rejected': 'A configuração foi recusada na televisão. Podes corrigir e enviar de novo.',
  'result.auth': 'O servidor recusou o utilizador ou a palavra-passe. Verifica os dados e envia de novo.',
  'result.network': 'A televisão não conseguiu contactar o servidor da lista. Verifica o endereço.',
  'result.empty': 'A lista não tem canais.',
  'result.invalid': 'A televisão não reconheceu esta lista. Verifica o endereço e o tipo.',
  'result.other': 'A televisão não conseguiu importar a lista. Tenta novamente.',
  expired: 'Este código expirou. Gera um novo código na televisão e lê-o outra vez.',
  closed: 'Esta sessão terminou. Gera um novo código na televisão.',
  badLink: 'Ligação incompleta. Lê o código QR da televisão outra vez.',
  offline: 'Sem ligação à televisão. A tentar novamente… Confirma que o telemóvel está na mesma rede Wi‑Fi.',
  isolation: 'Se esta página não ligar, a tua rede pode bloquear a comunicação entre dispositivos (isolamento Wi‑Fi). Liga o telemóvel à mesma rede da televisão, sem modo convidado.',
  retry: 'Tentar novamente',
};
type Dict = typeof ptPT;
const ptBR: Dict = {
  ...ptPT,
  title: 'NEXUS — Conectar sua TV',
  subtitle: 'Digite os dados da sua lista IPTV. Enviaremos a configuração diretamente para a sua TV.',
  connecting: 'Conectando à TV…', connected: 'Conectado à TV', codeHint: 'Confirme que a TV mostra o mesmo código.',
  username: 'Usuário', password: 'Senha', serverHint: 'Ex.: http://provedor.exemplo:8080',
  badUrl: 'Digite um endereço válido (http:// ou https://).',
  send: 'ENVIAR PARA A TV', confirmText: 'O código {code} é o mesmo que aparece na TV?',
  waitingTv: 'Confirme na TV. A TV está validando a lista…', done: 'Configuração enviada. Você pode voltar para a TV.',
  cancelled: 'Cancelado. Você pode fechar esta página.',
  'result.rejected': 'A configuração foi recusada na TV. Corrija e envie de novo.',
  'result.auth': 'O servidor recusou o usuário ou a senha. Verifique os dados e envie de novo.',
  'result.network': 'A TV não conseguiu acessar o servidor da lista. Verifique o endereço.',
  'result.invalid': 'A TV não reconheceu esta lista. Verifique o endereço e o tipo.',
  'result.other': 'A TV não conseguiu importar a lista. Tente novamente.',
  expired: 'Este código expirou. Gere um novo código na TV e leia de novo.', closed: 'Esta sessão terminou. Gere um novo código na TV.',
  badLink: 'Link incompleto. Leia o QR code da TV de novo.',
  offline: 'Sem conexão com a TV. Tentando de novo… Confirme que o celular está na mesma rede Wi‑Fi.',
  isolation: 'Se esta página não conectar, sua rede pode bloquear a comunicação entre aparelhos (isolamento Wi‑Fi). Conecte o celular à mesma rede da TV, sem modo convidado.',
};
const en: Dict = {
  title: 'NEXUS — Connect your TV',
  subtitle: 'Enter your IPTV list details. We will send the configuration straight to your TV.',
  connecting: 'Connecting to the TV…', connected: 'Connected to the TV', codeLabel: 'Confirmation code', codeHint: 'Check that the TV shows the same code.',
  name: 'List name', type: 'Type', xtream: 'Xtream Codes', m3u: 'M3U URL',
  server: 'Server', serverHint: 'e.g. http://provider.example:8080', username: 'Username', password: 'Password',
  show: 'Show', hide: 'Hide', url: 'M3U list address',
  required: 'Required.', badUrl: 'Enter a valid address (http:// or https://).', tooLong: 'Too long.',
  cancel: 'Cancel', send: 'SEND TO THE TV',
  confirmTitle: 'Confirm', confirmText: 'Is {code} the same code the TV shows?', confirmYes: 'Yes, send', confirmNo: 'No',
  sending: 'Sending…', waitingTv: 'Confirm on the TV. The TV is checking the list…',
  done: 'Configuration sent. You can go back to the TV.', cancelled: 'Cancelled. You can close this page.',
  'result.rejected': 'The configuration was refused on the TV. You can correct it and send again.',
  'result.auth': 'The server refused the username or password. Check them and send again.',
  'result.network': 'The TV could not reach the list server. Check the address.',
  'result.empty': 'The list has no channels.',
  'result.invalid': 'The TV did not recognise this list. Check the address and type.',
  'result.other': 'The TV could not import the list. Try again.',
  expired: 'This code expired. Create a new code on the TV and scan it again.', closed: 'This session ended. Create a new code on the TV.',
  badLink: 'Incomplete link. Scan the QR code on the TV again.',
  offline: 'No connection to the TV. Retrying… Check that the phone is on the same Wi‑Fi network.',
  isolation: 'If this page does not connect, your network may block devices from talking to each other (Wi‑Fi isolation). Connect the phone to the same network as the TV, not a guest network.',
  retry: 'Try again',
};
const es: Dict = {
  ...en,
  title: 'NEXUS — Conectar tu televisor',
  subtitle: 'Introduce los datos de tu lista IPTV. Enviaremos la configuración directamente a tu televisor.',
  connecting: 'Conectando con el televisor…', connected: 'Conectado al televisor', codeLabel: 'Código de confirmación', codeHint: 'Comprueba que el televisor muestra el mismo código.',
  name: 'Nombre de la lista', type: 'Tipo', server: 'Servidor', username: 'Usuario', password: 'Contraseña', show: 'Mostrar', hide: 'Ocultar', url: 'Dirección de la lista M3U',
  required: 'Campo obligatorio.', badUrl: 'Introduce una dirección válida (http:// o https://).', tooLong: 'Texto demasiado largo.',
  cancel: 'Cancelar', send: 'ENVIAR AL TELEVISOR', confirmTitle: 'Confirmar', confirmText: '¿El código {code} es el mismo que muestra el televisor?', confirmYes: 'Sí, enviar', confirmNo: 'No',
  sending: 'Enviando…', waitingTv: 'Confirma en el televisor. El televisor está validando la lista…',
  done: 'Configuración enviada. Puedes volver al televisor.', cancelled: 'Cancelado. Puedes cerrar esta página.',
  'result.other': 'El televisor no pudo importar la lista. Inténtalo de nuevo.',
  expired: 'Este código ha caducado. Genera uno nuevo en el televisor.', closed: 'Esta sesión terminó. Genera un código nuevo en el televisor.',
  offline: 'Sin conexión con el televisor. Reintentando… Comprueba que el móvil está en la misma red Wi‑Fi.',
  retry: 'Reintentar',
};

export type PhoneKey = keyof Dict;
export const PHONE_STRINGS = { 'pt-PT': ptPT, 'pt-BR': ptBR, en, es } as const;
export type PhoneLocale = keyof typeof PHONE_STRINGS;

export function phoneLocale(tags: readonly string[]): PhoneLocale {
  for (const t of tags) {
    const l = t.toLowerCase();
    if (l === 'pt-br') return 'pt-BR';
    if (l.startsWith('pt')) return 'pt-PT';
    if (l.startsWith('en')) return 'en';
    if (l.startsWith('es')) return 'es';
  }
  return 'pt-PT';
}

export const phoneT = (locale: PhoneLocale) => (key: PhoneKey, vars: Record<string, string> = {}) =>
  PHONE_STRINGS[locale][key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
