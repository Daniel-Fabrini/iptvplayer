import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { Opener, b64urlEncode, deriveKey } from '../crypto';

const SID = 'AAAAAAAAAAAAAAAAAAAAAA';
const SECRET = new Uint8Array(32).map((_, i) => i * 7);

/** Drives the real phone page (main.ts) in jsdom against a fake TV speaking the protocol. */
describe('phone page', () => {
  it('connects, validates, confirms the code, sends sealed data and shows success only after the TV says ok', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const opener = new Opener(deriveKey(SECRET, SID), SID);
    const bodies: string[] = [];
    let state = 'waiting';
    let polls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/status')) { polls++; if (polls >= 2) state = 'done'; return Response.json({ state, ...(state === 'done' ? { result: 'ok' } : {}) }); }
      bodies.push(String(init?.body));
      const m = opener.open<{ t: string }>(JSON.parse(String(init?.body)));
      state = m.t === 'hello' ? 'connected' : 'received';
      return Response.json({ state });
    }));
    Object.defineProperty(navigator, 'languages', { value: ['pt-PT'], configurable: true });
    document.body.innerHTML = '<div id="app"></div>';
    history.replaceState(null, '', `/p/${SID}/#k=${b64urlEncode(SECRET)}`);
    await import('./main');

    const send = await screen.findByRole('button', { name: 'ENVIAR PARA A TELEVISÃO' });
    expect(document.querySelector('.code strong')?.textContent).toMatch(/^\d{4}$/);
    expect((screen.getByLabelText('Nome da lista') as HTMLInputElement).value).toBe('A minha lista');
    fireEvent.click(send);
    expect(screen.getAllByText('Campo obrigatório.')).toHaveLength(3);
    fireEvent.input(screen.getByLabelText('Servidor'), { target: { value: 'not a url' } });
    fireEvent.input(screen.getByLabelText('Utilizador'), { target: { value: 'joao' } });
    const pw = screen.getByLabelText('Palavra-passe') as HTMLInputElement;
    fireEvent.input(pw, { target: { value: 'S3CRET' } });
    expect(pw.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar' }));
    expect(pw.type).toBe('text');
    fireEvent.click(send);
    expect(screen.getByText(/Introduz um endereço válido/)).toBeInTheDocument();
    fireEvent.input(screen.getByLabelText('Servidor'), { target: { value: 'http://prov.test:8080' } });
    fireEvent.click(send);
    expect(screen.getByRole('dialog')).toHaveTextContent(document.querySelector('.code strong')!.textContent!);
    fireEvent.click(screen.getByRole('button', { name: 'Sim, enviar' }));
    expect(await screen.findByText(/A televisão está a validar/)).toBeInTheDocument();
    expect(screen.queryByText(/Configuração enviada/)).toBeNull(); // never before the TV confirms
    await vi.advanceTimersByTimeAsync(4000);
    await waitFor(() => expect(screen.getByText('Configuração enviada. Podes regressar à televisão.')).toBeInTheDocument());
    expect(bodies).toHaveLength(2);
    for (const b of bodies) { expect(b).not.toContain('S3CRET'); expect(b).not.toContain('prov.test'); }
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});
