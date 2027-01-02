import type { Msg } from '../core';

/** About, privacy and transparency page. */
export const en = {
  'about.title': 'About & privacy',
  'about.hint': 'No ads, licence and privacy: your data stays on this device',
  'about.what': 'What PIPO is',
  'about.whatBody': 'PIPO is a player. It does not sell, host or provide channels, films or series. Content comes only from the playlists and accounts you add, under your responsibility with your provider.',
  'about.privacy': 'Privacy',
  'about.privacyBody': 'Your sources, favourites, history and settings are stored only on this device. Playlist addresses and passwords are encrypted (Android Keystore on Android). PIPO has no account, no analytics and no tracking: the app talks directly to your provider. To show cast photos, the title and the cast/director names are sent to TVmaze and Wikidata/Wikimedia (public photo sources); to show crests in Sports, the names of football and basketball teams and competitions from your guide are sent to Wikidata/Wikimedia; when you search for subtitles in the player, the title (or its TMDB id), the season and episode and the languages are sent to OpenSubtitles.com; no personal data. To show official football kick-off times, scores, tables and crests in Sports, the app asks football-data.org only for a period of dates or a competition (no personal data; as with any site, the provider sees the request\'s IP address). To show which channels broadcast football games, the app reads the public pages of Trivela (trivela.com.br) and Onde Dá? (ondeda.com): no personal data; those sites see the request\'s IP address; it can be turned off in Settings → Sports.',
  'about.payments': 'Ads and payments',
  'about.paymentsBody': 'PIPO shows no ads and has no subscriptions. The Google Play version has a free trial and then one optional one-time lifetime purchase, paid through Google Play; closed test versions charge nothing.',
  'about.problems': 'Something not working?',
  'about.problemsBody': 'Most playback problems come from the provider (server down, expired account, channel removed). Run “Test my list” on a source: it tells you whether the problem is the server, the playlist, your login, your connection or the player, and gives you a report without passwords to send to your provider.',
  'about.openSources': 'Open my sources',
  'about.limits': 'Honest limits of this version',
  'about.subtitles': 'Subtitles',
  'about.subtitlesBody': 'Subtitles: OpenSubtitles.com',
  'about.limitsBody': 'Playlists and the guide update while the app is open or when it starts; Android does not run them in the background. Tested with automated tests and public test streams; it has not been certified on every phone or TV model.',
  'about.footballData': 'Football data',
  'about.footballDataBody': 'Official kick-off times, scores, tables, top scorers and crests of the covered football competitions in Sports come from football-data.org (free plan: scores and schedules arrive with a delay). Games are still watched on your own channels.',
  'about.listings': 'Broadcast channels',
  'about.listingsBody': 'Which channels show a football game in Sports comes from two public TV listings, Trivela (trivela.com.br, Brazil) and Onde Dá? (ondeda.com, Portugal). While Sports is open, the app reads each page at most every 3 hours and keeps only the games, times and channel names. Nothing about you is sent; as with any site, they see the request\'s IP address. It can be turned off in Settings → Sports.',
} satisfies Record<string, Msg>;

type Keys = keyof typeof en;

export const ptPT: Record<Keys, Msg> = {
  'about.title': 'Sobre e privacidade',
  'about.hint': 'Sem anúncios, licença e privacidade: os seus dados ficam neste dispositivo',
  'about.what': 'O que é o PIPO',
  'about.whatBody': 'O PIPO é um leitor. Não vende, não aloja nem fornece canais, filmes ou séries. O conteúdo vem apenas das listas e contas que adicionar, sob a sua responsabilidade junto do seu fornecedor.',
  'about.privacy': 'Privacidade',
  'about.privacyBody': 'As suas fontes, favoritos, histórico e definições ficam guardados apenas neste dispositivo. Os endereços das listas e as palavras-passe são cifrados (Android Keystore no Android). O PIPO não tem conta, nem estatísticas, nem rastreamento: a aplicação comunica diretamente com o seu fornecedor. Só para o teste gratuito não recomeçar ao reinstalar, é enviado ao nosso servidor um código anónimo (hash irreversível do identificador do aparelho) e a data do primeiro uso; sem dados pessoais nem registo de IP. Para mostrar fotos do elenco, o título e os nomes do elenco/realização são enviados ao TVmaze e à Wikidata/Wikimedia (fontes públicas de fotos); para mostrar emblemas no Desporto, os nomes de equipas e competições de futebol e basquetebol do seu guia são enviados à Wikidata/Wikimedia; ao procurar legendas no leitor, o título (ou o seu id TMDB), a temporada e o episódio e as línguas são enviados ao OpenSubtitles.com; sem dados pessoais. Para mostrar horários oficiais, resultados, classificações e emblemas do futebol no Desporto, a aplicação pede ao football-data.org apenas um intervalo de datas ou uma competição (sem dados pessoais; como em qualquer site, o fornecedor vê o endereço IP do pedido). Para mostrar em que canais passam os jogos de futebol, a aplicação lê as páginas públicas da Trivela (trivela.com.br) e do Onde Dá? (ondeda.com): sem dados pessoais; esses sites veem o endereço IP do pedido; pode desligar em Definições → Desporto.',
  'about.payments': 'Anúncios e pagamentos',
  'about.paymentsBody': 'O PIPO não mostra anúncios e não tem subscrições. A versão da Google Play tem um teste gratuito e depois uma única compra vitalícia, paga através da Google Play; as versões de teste fechado não cobram nada.',
  'about.problems': 'Algo não funciona?',
  'about.problemsBody': 'A maioria dos problemas de reprodução vem do fornecedor (servidor em baixo, conta expirada, canal removido). Use “Testar a minha lista” numa fonte: indica se o problema é do servidor, da lista, do início de sessão, da sua ligação ou do leitor, e cria um relatório sem palavras-passe para enviar ao fornecedor.',
  'about.openSources': 'Abrir as minhas fontes',
  'about.limits': 'Limites honestos desta versão',
  'about.subtitles': 'Legendas',
  'about.subtitlesBody': 'Legendas: OpenSubtitles.com',
  'about.limitsBody': 'As listas e o guia atualizam com a aplicação aberta ou ao iniciá-la; o Android não as atualiza em segundo plano. Testado com testes automáticos e streams públicos de teste; não foi certificado em todos os modelos de telemóvel ou TV.',
  'about.footballData': 'Dados de futebol',
  'about.footballDataBody': 'Os horários oficiais, resultados, classificações, marcadores e emblemas das competições de futebol cobertas no Desporto vêm do football-data.org (plano gratuito: resultados e horários chegam com atraso). Os jogos continuam a ser vistos nos seus próprios canais.',
  'about.listings': 'Canais das transmissões',
  'about.listingsBody': 'Os canais onde passa cada jogo de futebol no Desporto vêm de duas grelhas públicas, Trivela (trivela.com.br, Brasil) e Onde Dá? (ondeda.com, Portugal). Com o Desporto aberto, a aplicação lê cada página no máximo de 3 em 3 horas e guarda só os jogos, as horas e os nomes dos canais. Nada sobre si é enviado; como em qualquer site, veem o endereço IP do pedido. Pode desligar em Definições → Desporto.',
};

export const ptBR: Record<Keys, Msg> = {
  ...ptPT,
  'about.hint': 'Sem anúncios, licença e privacidade: seus dados ficam neste aparelho',
  'about.whatBody': 'O PIPO é um player. Ele não vende, não hospeda nem fornece canais, filmes ou séries. O conteúdo vem apenas das listas e contas que você adicionar, sob sua responsabilidade junto ao seu provedor.',
  'about.privacyBody': 'Suas fontes, favoritos, histórico e configurações ficam salvos apenas neste aparelho. Os endereços das listas e as senhas são criptografados (Android Keystore no Android). O PIPO não tem conta, nem estatísticas, nem rastreamento: o app se comunica diretamente com o seu provedor. Só para o teste gratuito não recomeçar ao reinstalar, é enviado ao nosso servidor um código anônimo (hash irreversível do identificador do aparelho) e a data do primeiro uso; sem dados pessoais nem registro de IP. Para mostrar fotos do elenco, o título e os nomes do elenco/direção são enviados ao TVmaze e à Wikidata/Wikimedia (fontes públicas de fotos); para mostrar emblemas em Esportes, os nomes de times e competições de futebol e basquete do seu guia são enviados à Wikidata/Wikimedia; ao buscar legendas no player, o título (ou o seu id TMDB), a temporada e o episódio e os idiomas são enviados ao OpenSubtitles.com; sem dados pessoais. Para mostrar horários oficiais, placares, classificações e escudos do futebol em Esportes, o app pede ao football-data.org apenas um intervalo de datas ou um campeonato (sem dados pessoais; como em qualquer site, o provedor vê o endereço IP do pedido). Para mostrar em quais canais passam os jogos de futebol, o app lê as páginas públicas da Trivela (trivela.com.br) e do Onde Dá? (ondeda.com): sem dados pessoais; esses sites veem o endereço IP do pedido; dá para desligar em Configurações → Esportes.',
  'about.paymentsBody': 'O PIPO não exibe anúncios e não tem assinaturas. A versão da Google Play tem um teste gratuito e depois uma única compra vitalícia, paga pelo Google Play; as versões de teste fechado não cobram nada.',
  'about.problemsBody': 'A maioria dos problemas de reprodução vem do provedor (servidor fora do ar, conta expirada, canal removido). Use “Testar minha lista” em uma fonte: ela indica se o problema é do servidor, da lista, do login, da sua conexão ou do player, e gera um relatório sem senhas para enviar ao provedor.',
  'about.openSources': 'Abrir minhas fontes',
  'about.limitsBody': 'As listas e o guia são atualizados com o app aberto ou ao iniciá-lo; o Android não os atualiza em segundo plano. Testado com testes automáticos e streams públicos de teste; não foi certificado em todos os modelos de celular ou TV.',
  'about.footballDataBody': 'Os horários oficiais, placares, classificações, artilharia e escudos dos campeonatos de futebol cobertos em Esportes vêm do football-data.org (plano gratuito: placares e horários chegam com atraso). Os jogos continuam sendo vistos nos seus próprios canais.',
  'about.listingsBody': 'Os canais onde passa cada jogo de futebol em Esportes vêm de duas grades públicas, Trivela (trivela.com.br, Brasil) e Onde Dá? (ondeda.com, Portugal). Com Esportes aberto, o app lê cada página no máximo a cada 3 horas e guarda só os jogos, os horários e os nomes dos canais. Nada sobre você é enviado; como em qualquer site, elas veem o endereço IP do pedido. Dá para desligar em Configurações → Esportes.',
};

export const es: Record<Keys, Msg> = {
  'about.title': 'Acerca de y privacidad',
  'about.hint': 'Sin anuncios, licencia y privacidad: tus datos se quedan en este dispositivo',
  'about.what': 'Qué es PIPO',
  'about.whatBody': 'PIPO es un reproductor. No vende, aloja ni ofrece canales, películas ni series. El contenido proviene solo de las listas y cuentas que añadas, bajo tu responsabilidad ante tu proveedor.',
  'about.privacy': 'Privacidad',
  'about.privacyBody': 'Tus fuentes, favoritos, historial y ajustes se guardan solo en este dispositivo. Las direcciones de las listas y las contraseñas se cifran (Android Keystore en Android). PIPO no tiene cuenta, ni analíticas, ni rastreo: la app se comunica directamente con tu proveedor. Para mostrar fotos del reparto, el título y los nombres del reparto/dirección se envían a TVmaze y Wikidata/Wikimedia (fuentes públicas de fotos); para mostrar escudos en Deportes, los nombres de equipos y competiciones de fútbol y baloncesto de tu guía se envían a Wikidata/Wikimedia; al buscar subtítulos en el reproductor, el título (o su id de TMDB), la temporada y el episodio y los idiomas se envían a OpenSubtitles.com; sin datos personales. Para mostrar horarios oficiales, resultados, clasificaciones y escudos del fútbol en Deportes, la app pide a football-data.org solo un intervalo de fechas o una competición (sin datos personales; como en cualquier sitio, el proveedor ve la dirección IP de la petición). Para mostrar en qué canales se ven los partidos de fútbol, la app lee las páginas públicas de Trivela (trivela.com.br) y Onde Dá? (ondeda.com): sin datos personales; esos sitios ven la dirección IP de la petición; se puede desactivar en Ajustes → Deportes.',
  'about.payments': 'Anuncios y pagos',
  'about.paymentsBody': 'PIPO no muestra anuncios y no tiene suscripciones. La versión de Google Play tiene una prueba gratis y luego una única compra de por vida, pagada a través de Google Play; las versiones de prueba cerrada no cobran nada.',
  'about.problems': '¿Algo no funciona?',
  'about.problemsBody': 'La mayoría de los problemas de reproducción vienen del proveedor (servidor caído, cuenta vencida, canal eliminado). Usa “Probar mi lista” en una fuente: te indica si el problema es del servidor, de la lista, de tu inicio de sesión, de tu conexión o del reproductor, y te da un informe sin contraseñas para enviar a tu proveedor.',
  'about.openSources': 'Abrir mis fuentes',
  'about.limits': 'Límites honestos de esta versión',
  'about.subtitles': 'Subtítulos',
  'about.subtitlesBody': 'Subtítulos: OpenSubtitles.com',
  'about.limitsBody': 'Las listas y la guía se actualizan mientras la app está abierta o al iniciarla; Android no las actualiza en segundo plano. Probado con pruebas automáticas y transmisiones públicas de prueba; no se ha certificado en todos los modelos de teléfono o TV.',
  'about.footballData': 'Datos de fútbol',
  'about.footballDataBody': 'Los horarios oficiales, resultados, clasificaciones, goleadores y escudos de las competiciones de fútbol cubiertas en Deportes vienen de football-data.org (plan gratuito: resultados y horarios llegan con retraso). Los partidos se siguen viendo en tus propios canales.',
  'about.listings': 'Canales de las retransmisiones',
  'about.listingsBody': 'Los canales donde se ve cada partido de fútbol en Deportes vienen de dos guías públicas, Trivela (trivela.com.br, Brasil) y Onde Dá? (ondeda.com, Portugal). Con Deportes abierto, la app lee cada página como mucho cada 3 horas y guarda solo los partidos, las horas y los nombres de los canales. No se envía nada sobre ti; como en cualquier sitio, ven la dirección IP de la petición. Se puede desactivar en Ajustes → Deportes.',
};
