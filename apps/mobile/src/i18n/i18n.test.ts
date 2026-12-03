import { CATALOG, t, detectLocale, localeStore, LOCALES } from './index';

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

  it('detects the device language', () => {
    expect(detectLocale(['pt-BR'])).toBe('pt-BR');
    expect(detectLocale(['pt-PT', 'en'])).toBe('pt-PT');
    expect(detectLocale(['pt'])).toBe('pt-PT');
    expect(detectLocale(['de-DE', 'en-GB'])).toBe('en');
    expect(detectLocale(['fr'])).toBe('en');
    expect(detectLocale(['es-ES'])).toBe('es');
    expect(detectLocale(['es-419', 'en'])).toBe('es');
    expect(detectLocale(['it-IT'])).toBe('en'); // any other language: English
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
      expect(localeStore.get()).toBe('en');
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
