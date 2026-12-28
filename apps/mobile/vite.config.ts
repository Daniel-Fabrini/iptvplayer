import { defineConfig, type Plugin } from 'vite';

/**
 * Content-Security-Policy for production builds (dev needs inline scripts for hot reload).
 * Scripts only from the app itself: the main defence against XSS, which could otherwise ask the
 * non-extractable key to decrypt source secrets. Network, media and images stay open because
 * playlists, streams and logos come from the user's own providers on arbitrary hosts.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src * data: blob:",
  "media-src * data: blob:",
  "connect-src *",
  "font-src 'self' data:", // Vite inlines small font files as data: URIs
  // Movie trailers (Module 3): only YouTube's privacy-enhanced player, only when the viewer chooses "Trailer".
  "frame-src https://www.youtube-nocookie.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const securityHeaders = (): Plugin => ({
  name: 'nexus-security-meta',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    // Providers don't learn which page requested their logos and streams.
    { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
  ],
});
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;

// Relative base so the static build works from any path (GitHub Pages, S3, file share).
export default defineConfig({
  base: './',
  plugins: [react(), securityHeaders()],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  // pair.html: the phone page of "Configurar através do telemóvel", served by the Android shell over the LAN
  // (PairingServer.kt) from the same bundled assets. Self-contained: no CDN, no fonts, no app code.
  build: {
    target: 'es2022', sourcemap: true,
    // Built separately (vite.pair.config.ts): sharing chunks between the app and the phone page made the
    // app's main bundle import a shared chunk that imported it back (TDZ error, black screen in 0.9.0).
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)) } },
  },
});
