import type { Msg } from '../core';

/** About, privacy and transparency page. */
export const en = {
  'about.title': 'About & privacy',
  'about.hint': 'No ads, no purchases, your data stays on this device',
  'about.what': 'What NEXUS is',
  'about.whatBody': 'NEXUS is a player. It does not sell, host or provide channels, films or series. Content comes only from the playlists and accounts you add, under your responsibility with your provider.',
  'about.privacy': 'Privacy',
  'about.privacyBody': 'Your sources, favourites, history and settings are stored only on this device. Playlist addresses and passwords are encrypted (Android Keystore on Android). NEXUS has no account, no analytics and no tracking: the app talks directly to your provider and to nobody else.',
  'about.payments': 'Ads and payments',
  'about.paymentsBody': 'NEXUS shows no ads and has no in-app purchases or subscriptions. Nothing is ever charged from inside the app.',
  'about.problems': 'Something not working?',
  'about.problemsBody': 'Most playback problems come from the provider (server down, expired account, channel removed). Run “Test my list” on a source: it tells you whether the problem is the server, the playlist, your login, your connection or the player, and gives you a report without passwords to send to your provider.',
  'about.openSources': 'Open my sources',
  'about.limits': 'Honest limits of this version',
  'about.limitsBody': 'Playlists and the guide update while the app is open or when it starts; Android does not run them in the background. Tested with automated tests and public test streams; it has not been certified on every phone or TV model.',
} satisfies Record<string, Msg>;

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'about.title': 'Sobre e privacidade',
  'about.hint': 'Sem anúncios, sem compras, os seus dados ficam neste dispositivo',
  'about.what': 'O que é o NEXUS',
  'about.whatBody': 'O NEXUS é um leitor. Não vende, não aloja nem fornece canais, filmes ou séries. O conteúdo vem apenas das listas e contas que adicionar, sob a sua responsabilidade junto do seu fornecedor.',
  'about.privacy': 'Privacidade',
  'about.privacyBody': 'As suas fontes, favoritos, histórico e definições ficam guardados apenas neste dispositivo. Os endereços das listas e as palavras-passe são cifrados (Android Keystore no Android). O NEXUS não tem conta, nem estatísticas, nem rastreamento: a aplicação comunica diretamente com o seu fornecedor e com mais ninguém.',
  'about.payments': 'Anúncios e pagamentos',
  'about.paymentsBody': 'O NEXUS não mostra anúncios e não tem compras nem subscrições na aplicação. Nunca é cobrado nada a partir da aplicação.',
  'about.problems': 'Algo não funciona?',
  'about.problemsBody': 'A maioria dos problemas de reprodução vem do fornecedor (servidor em baixo, conta expirada, canal removido). Use “Testar a minha lista” numa fonte: indica se o problema é do servidor, da lista, do início de sessão, da sua ligação ou do leitor, e cria um relatório sem palavras-passe para enviar ao fornecedor.',
  'about.openSources': 'Abrir as minhas fontes',
  'about.limits': 'Limites honestos desta versão',
  'about.limitsBody': 'As listas e o guia atualizam com a aplicação aberta ou ao iniciá-la; o Android não as atualiza em segundo plano. Testado com testes automáticos e streams públicos de teste; não foi certificado em todos os modelos de telemóvel ou TV.',
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'about.hint': 'Sem anúncios, sem compras, seus dados ficam neste aparelho',
  'about.whatBody': 'O NEXUS é um player. Ele não vende, não hospeda nem fornece canais, filmes ou séries. O conteúdo vem apenas das listas e contas que você adicionar, sob sua responsabilidade junto ao seu provedor.',
  'about.privacyBody': 'Suas fontes, favoritos, histórico e configurações ficam salvos apenas neste aparelho. Os endereços das listas e as senhas são criptografados (Android Keystore no Android). O NEXUS não tem conta, nem estatísticas, nem rastreamento: o app se comunica diretamente com o seu provedor e com mais ninguém.',
  'about.paymentsBody': 'O NEXUS não exibe anúncios e não tem compras nem assinaturas no app. Nada é cobrado de dentro do app.',
  'about.problemsBody': 'A maioria dos problemas de reprodução vem do provedor (servidor fora do ar, conta expirada, canal removido). Use “Testar minha lista” em uma fonte: ela indica se o problema é do servidor, da lista, do login, da sua conexão ou do player, e gera um relatório sem senhas para enviar ao provedor.',
  'about.openSources': 'Abrir minhas fontes',
  'about.limitsBody': 'As listas e o guia são atualizados com o app aberto ou ao iniciá-lo; o Android não os atualiza em segundo plano. Testado com testes automáticos e streams públicos de teste; não foi certificado em todos os modelos de celular ou TV.',
};
