const CACHE_PREFIX = 'zenx-messenger-';
const CACHE = 'zenx-messenger-v5';
const BASE = self.registration.scope;
const INDEX_URL = new URL('index.html', BASE).href;
const CORE_URLS = [
  BASE,
  INDEX_URL,
  new URL('zenx-icon.svg', BASE).href,
  new URL('manifest.webmanifest', BASE).href,
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(CORE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Always prefer the latest app shell; use the cached copy only when offline.
  if (request.mode === 'navigate' || url.href === INDEX_URL) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put(request, response.clone());
          await cache.put(INDEX_URL, response.clone());
          return response;
        }
        if (response.status >= 500) {
          return (await caches.match(request))
            || (await caches.match(BASE))
            || (await caches.match(INDEX_URL))
            || response;
        }
        return response;
      } catch {
        return (await caches.match(request))
          || (await caches.match(BASE))
          || (await caches.match(INDEX_URL))
          || Response.error();
      }
    })());
    return;
  }

  // Hashed Vite assets are immutable, so cache-first is safe and fast.
  const isAppAsset =
    CORE_URLS.includes(url.href)
    || url.pathname.includes('/assets/')
    || ['script', 'style', 'image', 'font'].includes(request.destination);
  if (!isAppAsset) return;

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  })());
});


self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch {
      payload = {};
    }

    const conversationId = typeof payload.conversationId === 'string'
      ? payload.conversationId
      : '';
    if (!conversationId) return;

    const windows = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    const hasVisibleApp = windows.some(client => client.visibilityState === 'visible');
    if (hasVisibleApp) return;

    const title = typeof payload.title === 'string' && payload.title.length <= 80
      ? payload.title
      : 'Новое сообщение в ZENX';
    const body = typeof payload.body === 'string' && payload.body.length <= 140
      ? payload.body
      : 'Тебе пришло новое сообщение.';

    await self.registration.showNotification(title, {
      body,
      icon: new URL('zenx-icon.svg', BASE).href,
      badge: new URL('zenx-icon.svg', BASE).href,
      tag: 'zenx-conversation-' + conversationId,
      renotify: false,
      data: { conversationId },
    });
  })());
});

self.addEventListener('notificationclick', event => {
  const conversationId = event.notification?.data?.conversationId;
  event.notification?.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if (conversationId) {
          client.postMessage({ type: 'ZENX_OPEN_CONVERSATION', conversationId });
        }
        return;
      }
    }
    const target = new URL(BASE);
    if (conversationId) target.searchParams.set('openConversation', conversationId);
    await self.clients.openWindow(target.href);
  })());
});
