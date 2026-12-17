import './pair.css';
import { DEFAULT_NAME, parsePairLocation, validateForm, type FormErrors, type FormInput, type ResultKey, type StatusResponse } from '../protocol';
import { PairClient } from './client';
import { phoneLocale, phoneT, type PhoneKey } from './strings';

/**
 * The page the phone opens after scanning the TV's QR code (served by the TV over the LAN, see
 * PairingServer.kt). Plain DOM, no framework, no external resources. Nothing typed here is stored or logged.
 */
const locale = phoneLocale(typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []);
const t = phoneT(locale);
document.documentElement.lang = locale;
document.title = t('title');

const app = document.getElementById('app')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) e.append(c);
  return e;
}

const header = el('header', { className: 'hd' }, el('div', { className: 'mark', textContent: 'NEXUS' }), el('h1', { textContent: t('title') }), el('p', { className: 'sub', textContent: t('subtitle') }));
const banner = el('p', { className: 'banner', hidden: true });
banner.setAttribute('role', 'status');
const main = el('main');
app.replaceChildren(header, banner, main);

function message(key: PhoneKey, tone: 'info' | 'ok' | 'error' = 'info', extra?: Node) {
  main.replaceChildren(el('section', { className: `card msg msg--${tone}` }, el('p', { textContent: t(key) }), ...(extra ? [extra] : [])));
}

function showBanner(key: PhoneKey | undefined, tone: 'info' | 'error' = 'info') {
  banner.hidden = !key;
  banner.className = `banner banner--${tone}`;
  banner.textContent = key ? t(key) : '';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const loc = parsePairLocation(location.pathname, location.hash);
if (!loc) message('badLink', 'error');
else void run(new PairClient(loc.sessionId, loc.secret, `/p/${loc.sessionId}`));

async function goneMessage(client: PairClient) {
  const s = await client.status();
  message(s.ok && s.status.state === 'expired' ? 'expired' : 'closed', 'error');
}

async function run(client: PairClient) {
  message('connecting');
  let attempt = 0;
  for (;;) {
    const r = await client.hello();
    if (r.ok) break;
    if (r.reason === 'gone' || r.reason === 'rejected') return goneMessage(client);
    attempt++;
    showBanner('offline', 'error');
    if (attempt >= 3) main.replaceChildren(el('section', { className: 'card msg' }, el('p', { textContent: t('isolation') })));
    await sleep(Math.min(2000 * attempt, 6000));
  }
  showBanner(undefined);
  form(client);
}

function form(client: PairClient) {
  const state: FormInput = { type: 'xtream', name: DEFAULT_NAME, server: '', username: '', password: '', url: '' };
  const errs: Record<string, HTMLElement> = {};
  const inputs: Record<string, HTMLInputElement> = {};

  const field = (key: 'name' | 'server' | 'username' | 'password' | 'url', label: PhoneKey, attrs: Partial<HTMLInputElement> = {}, hint?: PhoneKey) => {
    const id = `f-${key}`;
    const input = el('input', { id, name: key, value: state[key], autocomplete: 'off', spellcheck: false, ...attrs });
    const err = el('span', { className: 'err', id: `${id}-err` });
    input.setAttribute('aria-describedby', `${id}-err`);
    input.setAttribute('autocapitalize', 'none');
    input.addEventListener('input', () => { state[key] = input.value; err.textContent = ''; input.removeAttribute('aria-invalid'); });
    inputs[key] = input;

    errs[key] = err;
    const row = el('div', { className: 'row' }, input);
    if (key === 'password') {
      const toggle = el('button', { type: 'button', className: 'ghost', textContent: t('show') });
      toggle.addEventListener('click', () => { const shown = input.type === 'text'; input.type = shown ? 'password' : 'text'; toggle.textContent = t(shown ? 'show' : 'hide'); });
      row.append(toggle);
    }
    if (hint) input.setAttribute('aria-describedby', `${id}-hint ${id}-err`);
    return el('div', { className: 'field' }, el('label', { className: 'lbl', htmlFor: id, textContent: t(label) }), row, ...(hint ? [el('span', { className: 'hint', id: `${id}-hint`, textContent: t(hint) })] : []), err);
  };

  const code = el('div', { className: 'code' }, el('span', { className: 'lbl', textContent: t('codeLabel') }), el('strong', { textContent: client.code }), el('span', { className: 'hint', textContent: t('codeHint') }));
  const status = el('p', { className: 'status', textContent: t('connected') });
  const name = field('name', 'name', { maxLength: 60 });
  const xtream = el('div', {}, field('server', 'server', { inputMode: 'url', placeholder: 'http://…' }, 'serverHint'), field('username', 'username'), field('password', 'password', { type: 'password', autocomplete: 'new-password' }));
  const m3u = el('div', { hidden: true }, field('url', 'url', { inputMode: 'url', placeholder: 'https://…/lista.m3u' }));

  const seg = el('div', { className: 'seg' });
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', t('type'));
  const segBtn = (type: FormInput['type'], key: PhoneKey) => {
    const b = el('button', { type: 'button', textContent: t(key) });
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => select(type));
    return b;
  };
  const bx = segBtn('xtream', 'xtream'); const bm = segBtn('m3u-url', 'm3u');
  seg.append(bx, bm);
  const select = (type: FormInput['type']) => {
    state.type = type;
    bx.setAttribute('aria-checked', String(type === 'xtream')); bm.setAttribute('aria-checked', String(type !== 'xtream'));
    xtream.hidden = type !== 'xtream'; m3u.hidden = type === 'xtream';
  };
  select('xtream');

  const feedback = el('p', { className: 'feedback', hidden: true });
  feedback.setAttribute('role', 'alert');
  const send = el('button', { type: 'submit', className: 'primary', textContent: t('send') });
  const cancel = el('button', { type: 'button', className: 'ghost', textContent: t('cancel') });
  cancel.addEventListener('click', () => { for (const k of Object.keys(state) as (keyof FormInput)[]) if (k !== 'type') state[k] = ''; message('cancelled'); });

  const f = el('form', { className: 'card', noValidate: true }, code, status, name, el('div', { className: 'field' }, el('span', { className: 'lbl', textContent: t('type') }), seg), xtream, m3u, feedback, el('div', { className: 'actions' }, send, cancel));
  main.replaceChildren(f);

  const showErrors = (e: FormErrors) => {
    let first: HTMLInputElement | undefined;
    for (const [k, v] of Object.entries(e)) {
      const input = inputs[k]; const err = errs[k];
      if (!input || !err) continue;
      err.textContent = t(v === 'required' ? 'required' : v === 'url' ? 'badUrl' : 'tooLong');
      input.setAttribute('aria-invalid', 'true');
      first ??= input;
    }
    first?.focus();
  };
  const setBusy = (busy: boolean) => { for (const i of Object.values(inputs)) i.disabled = busy; send.disabled = busy; bx.disabled = busy; bm.disabled = busy; };
  const say = (text: string | undefined, tone: 'info' | 'error' = 'info') => { feedback.hidden = !text; feedback.className = `feedback feedback--${tone}`; feedback.textContent = text ?? ''; };

  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    say(undefined);
    const v = validateForm(state);
    if (!v.ok) return showErrors(v.errors);
    confirmDialog(client.code, async () => {
      setBusy(true);
      say(t('sending'));
      const r = await client.submit(v.payload);
      if (!r.ok) {
        if (r.reason === 'gone') return goneMessage(client);
        setBusy(false);
        return say(t(r.reason === 'offline' ? 'offline' : 'result.other'), 'error');
      }
      say(t('waitingTv'));
      const final = await poll(client);
      if (final.state === 'done') { state.password = ''; return message('done', 'ok'); }
      if (final.state === 'failed') { setBusy(false); return say(t(`result.${(final.result ?? 'other') as Exclude<ResultKey, 'ok'>}` as PhoneKey), 'error'); }
      message(final.state === 'expired' ? 'expired' : 'closed', 'error');
    });
  });
}

/** Waits for the TV's verdict. Survives network drops (keeps retrying while the session lives). */
async function poll(client: PairClient): Promise<StatusResponse> {
  for (;;) {
    await sleep(1500);
    const r = await client.status();
    if (!r.ok) {
      if (r.reason === 'gone') return { state: 'closed' };
      showBanner('offline', 'error');
      continue;
    }
    showBanner(undefined);
    const s = r.status.state;
    if (s === 'done' || s === 'failed' || s === 'expired' || s === 'closed') return r.status;
  }
}

function confirmDialog(code: string, onYes: () => void) {
  const yes = el('button', { type: 'button', className: 'primary', textContent: t('confirmYes') });
  const no = el('button', { type: 'button', className: 'ghost', textContent: t('confirmNo') });
  const box = el('div', { className: 'dialog' }, el('h2', { textContent: t('confirmTitle') }), el('strong', { className: 'code-big', textContent: code }), el('p', { textContent: t('confirmText', { code }) }), el('div', { className: 'actions' }, yes, no));
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  const overlay = el('div', { className: 'overlay' }, box);
  const close = () => overlay.remove();
  yes.addEventListener('click', () => { close(); onYes(); });
  no.addEventListener('click', close);
  document.body.append(overlay);
  yes.focus();
}
