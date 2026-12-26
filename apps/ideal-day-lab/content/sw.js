// Offline shell only. Authenticated responses must never enter Cache Storage.
const CACHE_PREFIX = 'ideal-day-lab:' + self.registration.scope + ':';
const CACHE = CACHE_PREFIX + '2';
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
  await cache.addAll([...new Set(assets)]);
  await cache.put(indexUrl, index);
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
    .map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET'
      || request.headers.has('authorization') || request.headers.has('x-eazo-session')) return;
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
      if (isAsset && response.status === 200 && !/no-store|private/i.test(response.headers.get('cache-control') ?? '')) {
        event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
      }
      return response;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  })());
});
