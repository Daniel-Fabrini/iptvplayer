/**
 * Saves a text file chosen by the user.
 * - Android shell: `NexusAndroid.saveDocument(name, mime, text)` opens the system "Save to…" picker
 *   (Storage Access Framework) and resolves through `window.__nexusSaveResult(ok, error)`.
 * - Browser: a download link.
 */
interface SaveBridge { saveDocument?(name: string, mime: string, text: string): boolean }
declare global { interface Window { __nexusSaveResult?: (ok: boolean, error?: string) => void } }

export function saveTextFile(name: string, text: string, mime = 'application/json'): Promise<void> {
  const bridge = (typeof window !== 'undefined' ? (window.NexusAndroid as SaveBridge | undefined) : undefined);
  if (bridge?.saveDocument) {
    return new Promise((resolve, reject) => {
      window.__nexusSaveResult = (ok, error) => { window.__nexusSaveResult = undefined; if (ok) resolve(); else reject(new Error(error || 'cancelled')); };
      if (!bridge.saveDocument!(name, mime, text)) { window.__nexusSaveResult = undefined; reject(new Error('unavailable')); }
    });
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return Promise.resolve();
}
