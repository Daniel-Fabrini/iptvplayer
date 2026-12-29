import { REDACTED } from '@nexus/core';

/**
 * One masking helper for everything a settings / sources screen shows about a source (names, hosts, addresses,
 * provider and error messages, diagnostics, reports): credentials never reach the screen. Masked:
 *  - user-info in addresses (`http://user:pass@host`, `http://user@host`, and `user:pass@host` without a scheme);
 *  - credential parameters (`username=`, `user=`, `login=`, `password=`, `pass=`, `pwd=`, `token=`, `key=`, `auth=`…),
 *    inside an address or on their own (`get.php?username=ana&password=…`);
 *  - the user / password path segments of Xtream stream addresses (`/live/{user}/{pass}/123.ts`, movie, series,
 *    timeshift);
 *  - any literal secret passed in (a source's own username and password), plain or URL-encoded.
 * Everything else (host, port, path, other parameters) stays readable, so the viewer can still tell sources apart.
 * Pure string work: never logs its input.
 */
export const MASK = REDACTED;

const SCHEME = String.raw`\b[a-z][a-z0-9+.-]*:\/\/`;
const NOT_URL_END = String.raw`[^\s/?#"'<>]`;
const URL_USERINFO = new RegExp(`(${SCHEME})${NOT_URL_END.replace(']', '@]')}+@`, 'gi');
const STREAM_PATH = new RegExp(`(${SCHEME}${NOT_URL_END}+)\\/(live|movie|series|timeshift)\\/${NOT_URL_END}+\\/${NOT_URL_END}+\\/(?=${NOT_URL_END})`, 'gi');
const PARAM = /([?&;#]|\b)(user(?:name)?|login|pass(?:word|wd)?|pwd|token|access_?token|api_?key|key|auth|secret)=([^&#\s"'<>]+)/gi;
const BARE_USERINFO = /(^|[\s(["'])([^\s/:@"'<>()[\]]+):([^\s/@"'<>()[\]]+)@(?=[a-z0-9[])/gi;

/** Masks every credential in `text` (see above). `secrets`: literal values to hide as well (≥ 2 characters). */
export function maskCredentials(text: string | undefined | null, secrets: readonly (string | undefined)[] = []): string {
  if (!text) return '';
  let out = text
    .replace(URL_USERINFO, (_m, scheme: string) => `${scheme}${MASK}@`)
    .replace(STREAM_PATH, (_m, base: string, root: string) => `${base}/${root}/${MASK}/${MASK}/`)
    .replace(PARAM, (_m, sep: string, key: string) => `${sep}${key}=${MASK}`)
    .replace(BARE_USERINFO, (_m, lead: string) => `${lead}${MASK}@`);
  for (const s of secrets.filter((x): x is string => !!x && x.length >= 2).sort((a, b) => b.length - a.length)) {
    out = out.split(s).join(MASK);
    const enc = encodeURIComponent(s);
    if (enc !== s) out = out.split(enc).join(MASK);
  }
  return out;
}
