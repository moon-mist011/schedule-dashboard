// Service Worker。古い画面を掴まないよう、同一オリジンのファイルは
// network-first（オンラインでは常に最新、オフライン時だけキャッシュ）。
// 天気（気象庁）や Google API など外部への通信はキャッシュしない。
// VERSION は config.js の APP_VERSION と揃えること（テストで確認する）。

const VERSION = '1.1.0';
const CACHE_NAME = `schedule-dashboard-${VERSION}`;

const PRECACHE = [
  './',
  'index.html',
  'styles.css',
  'config.js',
  'manifest.webmanifest',
  'icon.svg',
  'js/app.js',
  'js/time.js',
  'js/weather.js',
  'js/events.js',
  'js/settings.js',
  'js/google-calendar.js',
  'js/demo.js',
  'js/icons.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 外部APIは素通し

  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const fallback = await caches.match('index.html');
          if (fallback) return fallback;
        }
        throw new Error('オフラインのため取得できません');
      }),
  );
});
