import { describe, expect, it } from 'vitest';
import { SourceError } from '@nexus/core';
import { t as translate } from '../i18n';
import { accountLine, accountView, errorFault, faultActions, faultMessage } from './text';

const ptBR = (k: Parameters<typeof translate>[0], v?: Parameters<typeof translate>[1]) => translate(k, v, 'pt-BR');
const err = (kind: ConstructorParameters<typeof SourceError>[0], status?: number, detail?: ConstructorParameters<typeof SourceError>[3]) => new SourceError(kind, 'x', status, detail);

describe('error fault attribution', () => {
  it('blames the provider (not the device) when the device is online and the server does not answer', () => {
    expect(errorFault(err('timeout'), true)).toBe('provider-down');
    expect(errorFault(err('network', undefined, { reason: 'dns' }), true)).toBe('provider-down');
    expect(errorFault(err('http', 503), true)).toBe('provider-down');
    expect(faultMessage(err('timeout'), ptBR, true)).toMatch(/internet deste aparelho está funcionando/);
  });

  it('blames the device internet when it is offline', () => {
    expect(errorFault(err('network', undefined, { reason: 'offline' }), true)).toBe('device');
    expect(errorFault(err('timeout'), false)).toBe('device');
    expect(faultMessage(err('timeout'), ptBR, false)).toMatch(/Este aparelho está sem internet/);
  });

  it('login refused, account refused (403 / disabled), expired account with its date', () => {
    expect(errorFault(err('auth', undefined, { reason: 'credentials-rejected' }))).toBe('login');
    expect(errorFault(err('http', 401))).toBe('login');
    expect(errorFault(err('http', 403))).toBe('provider-refused');
    expect(errorFault(err('expired', undefined, { reason: 'account-status', params: { status: 'Banned' } }))).toBe('provider-refused');
    expect(faultMessage(err('http', 403), ptBR)).toBe('O seu provedor recusou a conexão — a assinatura pode ter expirado ou atingiu o limite de telas. Fale com o provedor da lista.');
    const exp = err('expired', undefined, { reason: 'account-expired', params: { date: Date.UTC(2026, 0, 15, 12) } });
    expect(errorFault(exp)).toBe('expired');
    expect(faultMessage(exp, ptBR)).toMatch(/expirou em .*2026/);
  });

  it('empty or invalid playlist and 404 are the list’s fault; bad input is the details; the rest is the app', () => {
    expect(errorFault(err('empty'))).toBe('list');
    expect(errorFault(err('invalid', undefined, { reason: 'not-m3u' }))).toBe('list');
    expect(errorFault(err('http', 404))).toBe('list');
    expect(faultMessage(err('empty'), ptBR)).toMatch(/O problema é da lista, não do aplicativo/);
    expect(errorFault(err('invalid', undefined, { code: 'invalid-input', reason: 'no-secret' }))).toBe('details');
    expect(errorFault(new Error('boom'), true)).toBe('app');
  });

  it('offers a useful action for each fault', () => {
    expect(faultActions('device')).toContain('retry');
    expect(faultActions('login')[0]).toBe('edit');
    expect(faultActions('expired')[0]).toBe('sources');
  });
});

describe('Xtream account status (player_api user_info)', () => {
  const now = Date.UTC(2026, 11, 6);
  it('active account: expiry date and connections in use', () => {
    const s = { account: { status: 'Active', expiresAt: Date.UTC(2027, 2, 12, 12), maxConnections: 2, activeConnections: 1 } };
    expect(accountView(s, now)).toMatchObject({ state: 'active', active: 1, max: 2, full: false });
    expect(accountLine(s, ptBR, now)).toMatch(/^Assinatura ativa · expira em .*2027 · 1 de 2 telas em uso$/);
  });
  it('expired / full accounts; nothing invented when the provider sent no data', () => {
    expect(accountView({ account: { status: 'Active', expiresAt: now - 1 } }, now)?.state).toBe('expired');
    expect(accountView({ account: { status: 'Active', maxConnections: 1, activeConnections: 1 } }, now)?.full).toBe(true);
    expect(accountLine({ account: { status: 'Active' } }, ptBR, now)).toBe('Assinatura ativa');
    expect(accountLine({}, ptBR, now)).toBeUndefined();
  });
});
