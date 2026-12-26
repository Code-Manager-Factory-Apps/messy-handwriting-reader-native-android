/* Offline cache for the standalone HTTPS web build. Native Tauri bundles are self-contained. */
const CACHE_PREFIX = 'mhr-web-';
const ACTIVE_KEY = new URL('./.offline-active-cache', self.registration.scope);
const ASSET_LIST = new URL('./offline-assets.json', self.registration.scope);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(ASSET_LIST, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Offline asset list unavailable: ${response.status}`);
    const assets = await response.json();
    if (!Array.isArray(assets) || !assets.includes('./')) throw new Error('Invalid offline asset list');

    const stageName = `${CACHE_PREFIX}stage-${Date.now()}`;
    const stage = await caches.open(stageName);
    try {
      for (const asset of assets) {
        const url = new URL(asset, self.registration.scope);
        if (url.origin !== self.location.origin) throw new Error('Cross-origin offline asset rejected');
        const assetResponse = await fetch(url, { cache: 'no-store' });
        if (!assetResponse.ok) throw new Error(`Offline asset failed: ${url.pathname}`);
        await stage.put(url, assetResponse);
      }
      const pointer = await caches.open(`${CACHE_PREFIX}pointer`);
      await pointer.put(ACTIVE_KEY, new Response(stageName));
    } catch (error) {
      await caches.delete(stageName);
      throw error;
    }
    await caches.delete(stageName);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const pointer = await caches.open(`${CACHE_PREFIX}pointer`);
    const activeResponse = await pointer.match(ACTIVE_KEY);
    const activeName = activeResponse ? await activeResponse.text() : '';
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== activeName && name !== `${CACHE_PREFIX}pointer`) await caches.delete(name);
    }
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const pointer = await caches.open(`${CACHE_PREFIX}pointer`);
    const activeResponse = await pointer.match(ACTIVE_KEY);
    const activeName = activeResponse ? await activeResponse.text() : '';
    const cached = activeName ? await caches.match(request, { cacheName: activeName }) : undefined;
    if (cached) return cached;
    try { return await fetch(request); }
    catch { return (activeName && await caches.match(new URL('./', self.registration.scope), { cacheName: activeName })) || Response.error(); }
  })());
});
