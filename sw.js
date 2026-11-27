const CACHE = 'race-tracker-v5';
const TILE_CACHE = 'race-tracker-tiles-v1';
const LIVE_API_HOSTS = new Set([
  'overpass-api.de',
  'overpass.kumi.systems',
  'routing.openstreetmap.de',
  'router.project-osrm.org',
  'nominatim.openstreetmap.org',
  'api.open-meteo.com',
  'api.open-elevation.com',
]);

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const urls = ['./', './index.html'];
    await Promise.allSettled(urls.map(u => cache.add(u)));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => k !== CACHE && k !== TILE_CACHE)
        .map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

async function trimTileCache(cache) {
  const keys = await cache.keys();
  if (keys.length > 200) {
    await Promise.all(keys.slice(0, keys.length - 200).map(k => cache.delete(k)));
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Always send live routing/geocoding/elevation APIs straight to network
  if (LIVE_API_HOSTS.has(url.hostname)) return;

  // Navigation requests: network-first with cache fallback
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      } catch (e) {
        return (await cache.match(req)) ||
               (await cache.match('./index.html')) ||
               (await cache.match('./')) ||
               Response.error();
      }
    })());
    return;
  }

  // OpenStreetMap tiles: cache-first with capped background cache
  if (url.hostname === 'tile.openstreetmap.org' || url.hostname.endsWith('.tile.openstreetmap.org')) {
    event.respondWith((async () => {
      const cache = await caches.open(TILE_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && (res.ok || res.type === 'opaque')) {
        cache.put(req, res.clone()).then(() => trimTileCache(cache)).catch(() => {});
      }
      return res;
    })());
    return;
  }

  // Same-origin static assets & unpkg Leaflet bundle: cache-first with background refresh
  if (url.origin === self.location.origin || url.hostname === 'unpkg.com') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      const netPromise = fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      if (hit) return hit;
      const res = await netPromise;
      return res || Response.error();
    })());
  }
});
