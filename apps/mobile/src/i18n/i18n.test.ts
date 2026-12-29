import { CATALOG, DEFAULT_LOCALE, t, detectLocale, localeStore, LOCALES, type MessageKey } from './index';

describe('i18n catalogue', () => {
  it('every key exists in every locale and no translation is empty', () => {
    const keys = Object.keys(CATALOG.en).sort();
    for (const l of LOCALES) {
      expect(Object.keys(CATALOG[l]).sort()).toEqual(keys);
      for (const k of keys) {
        const m = CATALOG[l][k]!;
        const forms = typeof m === 'string' ? [m] : [m.one, m.other];
        forms.forEach((f) => expect(f.trim(), `${l}:${k}`).not.toBe(''));
      }
    }
  });

  it('keeps the same {placeholders} in every translation', () => {
    const vars = (m: unknown) => [...JSON.stringify(m).matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
    for (const k of Object.keys(CATALOG.en)) {
      for (const l of LOCALES) expect(new Set(vars(CATALOG[l][k])), `${l}:${k}`).toEqual(new Set(vars(CATALOG.en[k])));
    }
  });

  it('detects the device language; European Portuguese is the default', () => {
    expect(detectLocale(['pt-BR'])).toBe('pt-BR');
    expect(detectLocale(['pt-br'])).toBe('pt-BR');
    expect(detectLocale(['pt-PT', 'en'])).toBe('pt-PT');
    expect(detectLocale(['pt'])).toBe('pt-PT');
    expect(detectLocale(['pt-AO'])).toBe('pt-PT'); // any other Portuguese: Portugal
    expect(detectLocale(['de-DE', 'en-GB'])).toBe('en'); // first supported tag wins
    expect(detectLocale(['en-US'])).toBe('en');
    expect(detectLocale(['es-ES'])).toBe('es');
    expect(detectLocale(['es-419', 'en'])).toBe('es');
    expect(detectLocale(['fr'])).toBe('pt-PT'); // anything else: Portuguese (Portugal)
    expect(detectLocale(['it-IT'])).toBe('pt-PT');
    expect(detectLocale([])).toBe('pt-PT');
    expect(DEFAULT_LOCALE).toBe('pt-PT');
  });

  it('a missing message falls back to European Portuguese, then English', () => {
    const key = 'nav.settings' as const;
    const saved = CATALOG.es[key];
    try {
      delete CATALOG.es[key];
      expect(t(key, undefined, 'es')).toBe('Definições');
    } finally { CATALOG.es[key] = saved!; }
  });

  it('pt-BR and pt-PT have the same keys and differ where the two variants differ', () => {
    expect(Object.keys(CATALOG['pt-BR']).sort()).toEqual(Object.keys(CATALOG['pt-PT']).sort());
    const pt = (k: string) => t(k as MessageKey, undefined, 'pt-PT');
    const br = (k: string) => t(k as MessageKey, undefined, 'pt-BR');
    // European Portuguese wording.
    expect(pt('shell.forYou')).toBe('Para si');
    expect(pt('shell.live')).toBe('Em direto');
    expect(pt('shell.sports')).toBe('Desporto');
    expect(pt('player.fullscreen')).toBe('Ecrã inteiro');
    expect(pt('pair.entry')).toMatch(/telemóvel/);
    expect(pt('pair.manualEntry')).toMatch(/comando/);
    expect(pt('nav.settings')).toBe('Definições');
    // Brazilian wording.
    expect(br('shell.forYou')).toBe('Para você');
    expect(br('shell.live')).toBe('Ao vivo');
    expect(br('shell.sports')).toBe('Esportes');
    expect(br('player.fullscreen')).toBe('Tela cheia');
    expect(br('pair.entry')).toMatch(/celular/);
    expect(br('pair.manualEntry')).toMatch(/controle remoto/);
    expect(br('diag.download')).toMatch(/^Baixar/);
    expect(br('nav.settings')).toBe('Configurações');
    // Module 10 (onboarding, licence, global states): the same split.
    expect(pt('offline.title')).toBe('Sem ligação à internet');
    expect(br('offline.title')).toBe('Sem conexão com a internet');
    expect(pt('crash.title')).toBe('Algo correu mal neste ecrã');
    expect(br('crash.title')).toBe('Algo deu errado nesta tela');
    expect(pt('license.trialBody')).toMatch(/sem subscrição/);
    expect(br('license.trialBody')).toMatch(/sem assinatura/);
    expect(pt('onboard.xtreamHint')).toMatch(/utilizador e palavra-passe do fornecedor/);
    expect(br('onboard.xtreamHint')).toMatch(/usuário e senha do seu provedor/);
    expect(pt('license.keepsSettings')).toMatch(/Definições/);
    expect(br('license.keepsSettings')).toMatch(/Configurações/);
    // Sports: each variant's own names of the sports.
    expect([pt('sports.sport.volleyball'), br('sports.sport.volleyball')]).toEqual(['Voleibol', 'Vôlei']);
    expect([pt('sports.sport.tennis'), br('sports.sport.tennis')]).toEqual(['Ténis', 'Tênis']);
    expect([pt('sports.discipline.handball'), br('sports.discipline.handball')]).toEqual(['Andebol', 'Handebol']);
    expect([pt('sports.discipline.baseball'), br('sports.discipline.baseball')]).toEqual(['Basebol', 'Beisebol']);
    expect([pt('sports.discipline.rugby'), br('sports.discipline.rugby')]).toEqual(['Râguebi', 'Rúgbi']);
    expect([pt('sports.status.onAir'), br('sports.status.onAir')]).toEqual(['Em emissão', 'No ar']);
    expect([pt('sports.homeRail'), br('sports.homeRail')]).toEqual(['Desporto agora', 'Esportes agora']);
    expect([pt('sports.sport.ufc'), br('sports.sport.ufc'), t('sports.sport.ufc', undefined, 'es'), t('sports.sport.ufc', undefined, 'en')]).toEqual(['MMA', 'MMA', 'MMA', 'MMA']);
    // The sections of their own (chips and rails), in each variant's words.
    const both = (k: string) => [pt(`sports.sport.${k}`), br(`sports.sport.${k}`)];
    expect(both('americanfootball')).toEqual(['Futebol americano', 'Futebol americano']);
    expect(both('icehockey')).toEqual(['Hóquei no gelo', 'Hóquei']);
    expect(both('baseball')).toEqual(['Basebol', 'Beisebol']);
    expect(both('handball')).toEqual(['Andebol', 'Handebol']);
    expect(both('futsal')).toEqual(['Futsal', 'Futsal']);
    expect(both('motorsport')).toEqual(['Automobilismo', 'Automobilismo']);
    expect(both('combat')).toEqual(['Desportos de combate', 'Lutas']);
    expect(both('rugby')).toEqual(['Râguebi', 'Rúgbi']);
    expect(both('golf')).toEqual(['Golfe', 'Golfe']);
    expect(both('cycling')).toEqual(['Ciclismo', 'Ciclismo']);
    expect([t('sports.sport.icehockey', undefined, 'es'), t('sports.sport.icehockey', undefined, 'en')]).toEqual(['Hockey sobre hielo', 'Ice hockey']);
    for (const k of ['americanfootball', 'icehockey', 'baseball', 'handball', 'futsal', 'motorsport', 'combat', 'rugby', 'golf', 'cycling', 'athletics', 'swimming', 'rollerhockey']) {
      for (const loc of ['en', 'pt-PT', 'pt-BR', 'es'] as const) {
        expect(t(`sports.sport.${k}` as MessageKey, undefined, loc), `${loc} ${k}`).not.toBe(`sports.sport.${k}`);
        expect(t(`sports.rail.${k}` as MessageKey, undefined, loc), `${loc} rail ${k}`).not.toBe(`sports.rail.${k}`);
      }
    }
    // European Portuguese addresses the viewer formally on these screens (o seu / a sua), never "tu".
    for (const k of ['welcome.text', 'welcome.private', 'loadError.title', 'loadError.safe']) expect(pt(k), k).not.toMatch(/\b(tua|teu|tuas|teus)\b/);
    // No European Portuguese left in the Brazilian catalogue (words and constructions only used in Portugal).
    const european = /\b(ecrã|ecrãs|telemóve(l|is)|comando|definições|em direto|desporto|utilizador(es)?|ficheiros?|palavras?-passe|registar|partilhar|fornecedor|carregue|demasiad[oa]s?|tem de|têm de|televisão|ligação|já não)\b/i;
    const leftovers = Object.keys(CATALOG['pt-BR']).filter((k) => european.test(JSON.stringify(CATALOG['pt-BR'][k])));
    expect(leftovers).toEqual([]);
    // …and no Brazilian wording in the European catalogue.
    const brazilian = /\b(tela|celular|controle remoto|você|baixar|usuário|configurações|esportes|ao vivo|gerenciar)\b/i;
    expect(Object.keys(CATALOG['pt-PT']).filter((k) => brazilian.test(JSON.stringify(CATALOG['pt-PT'][k])))).toEqual([]);
  });

  it('follows the device until a language is chosen, and again after "Device language"', () => {
    const langs = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es-AR']);
    try {
      localeStore.useDevice();
      expect(localeStore.followsDevice()).toBe(true);
      expect(localeStore.get()).toBe('es');
      expect(t('nav.settings')).toBe('Ajustes');
      localeStore.set('pt-PT');
      expect(localeStore.followsDevice()).toBe(false);
      localeStore.reload();
      expect(localeStore.get()).toBe('pt-PT'); // an explicit choice survives a restart
      localeStore.useDevice();
      localeStore.reload();
      expect(localeStore.get()).toBe('es'); // device language read again on start
      langs.mockReturnValue(['fr-FR']);
      localeStore.reload();
      expect(localeStore.get()).toBe('pt-PT'); // unsupported device language: the default
    } finally { langs.mockRestore(); localeStore.set('en'); }
  });

  it('persists the choice and translates', () => {
    localeStore.set('pt-PT');
    expect(t('nav.settings')).toBe('Definições');
    expect(localStorage.getItem('nexus.locale.v1')).toBe('pt-PT');
    localeStore.set('pt-BR');
    expect(t('nav.settings')).toBe('Configurações');
    localeStore.set('en');
    expect(t('settings.version', { version: '0.4.0' })).toBe('Version 0.4.0');
  });
});
