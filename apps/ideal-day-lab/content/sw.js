// Offline shell only. Authenticated responses must never enter Cache Storage.
const CACHE = 'ideal-day-lab-shell-v3';
const scope = new URL(self.registration.scope);
const indexUrl = new URL('index.html', scope).href;
self.addEventListener('install', event => event.waitUntil((async () => {
  const index = await fetch(indexUrl, { cache: 'reload' });
  if (!index.ok) throw new Error('Unavailable app shell');
  const html = await index.clone().text();
  const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map(match => new URL(match[1], scope))
    .filter(url => url.origin === scope.origin && url.pathname.startsWith(scope.pathname + 'assets/'))
    .map(url => url.href);
  const cache = await caches.open(CACHE);
  await cache.addAll(assets);
  await cache.put(indexUrl, index);
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await caches.delete('ideal-day-lab-v2');
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  const isDocument = request.mode === 'navigate' && [scope.pathname, new URL(indexUrl).pathname].includes(url.pathname);
  const isAsset = url.pathname.startsWith(scope.pathname + 'assets/') && ['script', 'style', 'font', 'image'].includes(request.destination);
  if (!isDocument && !isAsset) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(isDocument ? indexUrl : request);
    if (isAsset && cached) return cached;
    try {
      const response = await fetch(request);
      if (isAsset && response.ok) await cache.put(request, response.clone());
      return response;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  })());
});
