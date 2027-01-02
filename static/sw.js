const CACHE_NAME = 'shikimx-v19';
const FONT_CACHE_NAME = 'shikimx-fonts-v1';
const IMAGE_CACHE_NAME = 'shikimx-images-v2';
const API_CACHE_NAME = 'shikimx-api-v2';

const IMAGE_LIMIT = 400;
let imageWrites = Promise.resolve();

async function trimImages(cache) {
  const keys = await cache.keys();
  const excess = keys.length - IMAGE_LIMIT;
  if (excess > 0) {
    await Promise.all(keys.slice(0, excess).map(key => cache.delete(key)));
  }
}

// Serialise eviction for concurrent poster requests. A quota error must
// never replace a successful network response with a broken image.
function storeImage(cache, request, response) {
  imageWrites = imageWrites.then(async () => {
    await cache.put(request, response);
    await trimImages(cache);
  }).catch(() => {});
  return imageWrites;
}

const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/static/icons/icon-192.png?v=2',
  '/static/icons/icon-512.png?v=2',
  '/static/css/tabler-icons.min.css',
  '/static/css/fonts.css',
  '/static/fonts/tabler-icons.woff2'
];

// Install Event: Pre-cache core application shell and static assets
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(STATIC_ASSETS).catch(err => {
        console.warn('[SW] Cache addAll partial warning:', err);
      });
    })
  );
  self.skipWaiting();
});

// Activate Event: Clean up stale caches from older versions
self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.disable();
        } catch (e) {}
      }
      await trimImages(await caches.open(IMAGE_CACHE_NAME)).catch(() => {});
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(key => key !== CACHE_NAME && key !== FONT_CACHE_NAME && key !== IMAGE_CACHE_NAME && key !== API_CACHE_NAME)
          .map(key => {
            console.log('[SW] Deleting old cache:', key);
            return caches.delete(key);
          })
      );
    })()
  );
  self.clients.claim();
});

// Fetch Event: Intelligent offline caching strategy
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }

  // 0. Ignore non-http/https schemes (e.g. chrome-extension://, moz-extension://, blob:, data:)
  if (!request.url.startsWith('http://') && !request.url.startsWith('https://')) {
    return;
  }

  const requestUrl = new URL(request.url);

  // 1. Skip external cross-origin requests (e.g. Shikimori CDN images, external posters) so the browser
  // loads them directly via native HTTP/2 multiplexing without Service Worker thread bottleneck
  if (
    requestUrl.origin !== self.location.origin &&
    requestUrl.hostname !== 'fonts.googleapis.com' &&
    requestUrl.hostname !== 'fonts.gstatic.com'
  ) {
    return;
  }

  // 2. Skip OAuth, mutation, and personalized/session-scoped routes
  if (
    requestUrl.pathname.startsWith('/login') ||
    requestUrl.pathname.startsWith('/auth') ||
    requestUrl.pathname.startsWith('/logout') ||
    requestUrl.pathname.startsWith('/api/rate') ||
    requestUrl.pathname.startsWith('/api/profile') ||
    requestUrl.pathname.startsWith('/api/settings') ||
    requestUrl.pathname.startsWith('/api/push') ||
    requestUrl.pathname.startsWith('/api/google') ||
    requestUrl.pathname.startsWith('/api/system/status') ||
    requestUrl.pathname.startsWith('/api/continue_watching') ||
    requestUrl.pathname.startsWith('/api/tab/rates') ||
    requestUrl.pathname.startsWith('/api/tab/favourites') ||
    requestUrl.pathname.startsWith('/api/tab/friends') ||
    requestUrl.pathname.startsWith('/api/tab/history') ||
    requestUrl.pathname.startsWith('/api/history') ||
    (requestUrl.pathname.startsWith('/api/anime/') && !requestUrl.pathname.endsWith('/anicli') && !requestUrl.pathname.endsWith('/video')) ||
    requestUrl.pathname.startsWith('/api/manga/')
  ) {
    return;
  }

  // 2. Google Fonts & Web Fonts (fonts.googleapis.com, fonts.gstatic.com)
  if (requestUrl.hostname === 'fonts.googleapis.com' || requestUrl.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.match(request).then(cachedResponse => {
        if (cachedResponse) {
          return cachedResponse;
        }
        const fetchPromise = fetch(request).then(networkResponse => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(FONT_CACHE_NAME).then(cache => cache.put(request, clone));
          }
          return networkResponse;
        }).catch(() => {
          return new Response('', { status: 200, headers: { 'Content-Type': 'text/css' } });
        });

        // Fast fallback timeout (1.5s) so page rendering is never blocked by slow external fonts
        const timeoutPromise = new Promise(resolve => {
          setTimeout(() => {
            resolve(new Response('', { status: 200, headers: { 'Content-Type': 'text/css' } }));
          }, 1500);
        });

        return Promise.race([fetchPromise, timeoutPromise]);
      })
    );
    return;
  }

  // 3. Static Assets (/static/*, /favicon.ico, /manifest.json)
  // Cache-First with ignoreSearch: true ONLY for static asset files (bundle.css, bundle.js, etc.)
  if (
    requestUrl.pathname.startsWith('/static/dist/') ||
    requestUrl.pathname.startsWith('/static/fonts/') ||
    requestUrl.pathname.startsWith('/static/icons/') ||
    requestUrl.pathname.startsWith('/static/css/') ||
    requestUrl.pathname === '/favicon.ico' ||
    requestUrl.pathname === '/manifest.json'
  ) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then(cachedResponse => {
        if (cachedResponse) {
          return cachedResponse;
        }
        // If not found with request object, try matching by pathname directly in cache
        return caches.match(requestUrl.pathname).then(cachedByPath => {
          if (cachedByPath) {
            return cachedByPath;
          }
          return fetch(request).then(networkResponse => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
            }
            return networkResponse;
          }).catch(err => {
            console.warn('[SW] Offline static asset fetch failed:', request.url, err);
            return caches.match(requestUrl.pathname, { ignoreSearch: true });
          });
        });
      })
    );
    return;
  }

  // 4. Cached Images (Local image proxy & direct Shikimori / external CDN image assets)
  const isImageRequest =
    request.destination === 'image' ||
    requestUrl.pathname.match(/\.(png|jpg|jpeg|webp|gif|svg|avif)($|\?)/i) ||
    requestUrl.hostname.includes('shikimori') ||
    requestUrl.pathname.startsWith('/cache/img') ||
    requestUrl.pathname.startsWith('/static/img_cache/');

  if (isImageRequest) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(cache => {
        return cache.match(request).then(cachedResponse => {
          if (cachedResponse) {
            return cachedResponse;
          }
          return fetch(request).then(networkResponse => {
            if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
              event.waitUntil(storeImage(cache, request, networkResponse.clone()));
            }
            return networkResponse;
          }).catch(() => {
            return cachedResponse || new Response('', { status: 404, statusText: 'Image Not Cached' });
          });
        });
      })
    );
    return;
  }

  // 5. HTML Navigation Requests (App Shell: /)
  if (request.mode === 'navigate' || requestUrl.pathname === '/') {
    event.respondWith(
      fetch(request).then(networkResponse => {
        if (networkResponse && networkResponse.status === 200) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then(cache => cache.put('/', clone));
        }
        return networkResponse;
      }).catch(() => {
        return caches.match('/', { ignoreSearch: true }).then(cachedIndex => {
          if (cachedIndex) {
            return cachedIndex;
          }
          return caches.match(request, { ignoreSearch: true });
        });
      })
    );
    return;
  }

  // Version information must be current on the first opening after an update.
  if (requestUrl.origin === self.location.origin && requestUrl.pathname === '/api/about') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(API_CACHE_NAME)
            .then(cache => cache.put(request, copy)).catch(() => {}));
        }
        return response;
      } catch {
        return (await caches.match(request, { cacheName: API_CACHE_NAME })) || Response.error();
      }
    })());
    return;
  }

  // 6. Stale-While-Revalidate for public catalog/reference endpoints (never personal user_rate/friends data)
  const isCachableApiEndpoint =
    request.method === 'GET' &&
    requestUrl.origin === self.location.origin &&
    (
      requestUrl.pathname.startsWith('/api/character/') ||
      requestUrl.pathname.startsWith('/api/club/') ||
      requestUrl.pathname.startsWith('/api/catalog') ||
      requestUrl.pathname.startsWith('/api/tab/explore') ||
      requestUrl.pathname.startsWith('/api/calendar') ||
      requestUrl.pathname.startsWith('/api/top100') ||
      requestUrl.pathname.startsWith('/api/news') ||
      requestUrl.pathname.startsWith('/api/recommendations')
    );

  if (isCachableApiEndpoint) {
    event.respondWith(
      caches.open(API_CACHE_NAME).then(cache => {
        return cache.match(request).then(cachedResponse => {
          const networkFetch = fetch(request)
            .then(networkResponse => {
              if (networkResponse && networkResponse.status === 200) {
                cache.put(request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => cachedResponse);

          return cachedResponse || networkFetch;
        });
      })
    );
    return;
  }

  // 7. Default Network-First with Cache fallback for all other API / dynamic GET requests (exact URL match)
  event.respondWith(
    fetch(request).catch(() => caches.match(request))
  );
});

// Web Push (Firebase Cloud Messaging HTTP v1) handler
self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { notification: { title: 'Shiki MX', body: event.data ? event.data.text() : '' } };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || data.title || 'Shiki MX';
  const body = notif.body || data.body || 'Вышла новая серия!';
  const icon = notif.icon || data.icon || '/static/icons/icon-192.png?v=2';
  const image = notif.image || data.image || undefined;
  const targetUrl =
    (payload.fcmOptions && payload.fcmOptions.link) ||
    data.url ||
    '/';

  const options = {
    body,
    icon,
    badge: '/static/icons/icon-192.png?v=2',
    data: { url: targetUrl },
    vibrate: [120, 60, 120],
  };
  if (image) {
    options.image = image;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (client.url.includes(self.location.origin)) {
            client.navigate(targetUrl).catch(() => {});
            return client.focus();
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
