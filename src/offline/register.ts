/** Call once from the standalone web entry point after rendering the app shell. */
export async function registerOfflineCache(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if ('__TAURI_INTERNALS__' in window || !window.isSecureContext) return;

  try {
    const base = new URL('.', document.baseURI);
    await navigator.serviceWorker.register(new URL('service-worker.js', base), { scope: base.pathname });
  } catch (error) {
    // The app remains usable online; only offline readiness is unavailable.
    console.warn('Offline cache setup did not complete', error instanceof Error ? error.message : 'unknown error');
  }
}
