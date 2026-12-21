// Service worker: offline app shell + receives text from Android's Share menu.
// Shared text is handled entirely on the device; it is never sent to the web host.
const VERSION = 'v4';
const SHELL = `textshare-shell-${VERSION}`;
const SHARE_CACHE = 'textshare-share';
const FILES = [
  './',
  'index.html',
  'app.js',
  'core.js',
  'relay.js',
  'vendor/qrcode.js',
  'vendor/mqtt.esm.js',
  'style.css',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('textshare-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // relay traffic goes straight to the network

  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith(
      (async () => {
        const form = await e.request.formData();
        const data = {
          title: form.get('title') || '',
          text: form.get('text') || '',
          url: form.get('url') || '',
        };
        const cache = await caches.open(SHARE_CACHE);
        await cache.put('pending', new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
        return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
      })(),
    );
    return;
  }

  if (e.request.method !== 'GET') return;

  // Network first so updates show up, cache as a fallback for offline use.
  e.respondWith(
    (async () => {
      try {
        const res = await fetch(e.request);
        if (res.ok) {
          const cache = await caches.open(SHELL);
          cache.put(e.request, res.clone());
        }
        return res;
      } catch {
        const cache = await caches.open(SHELL);
        return (await cache.match(e.request, { ignoreSearch: true })) || (await cache.match('index.html'));
      }
    })(),
  );
});

// Tapping a notification brings the app to the front (or opens it).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = all.find((c) => c.url.startsWith(self.registration.scope));
      if (existing) return existing.focus();
      return self.clients.openWindow(self.registration.scope);
    })(),
  );
});
