/* Service Worker cho phép ứng dụng chạy offline và hỗ trợ hiển thị thông báo nhắc học */

const CACHE_NAME = 'hanziflow-v2';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
  './data/mmah.json',
  './sample/vocab-sample.csv',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Chỉ cache tài nguyên cùng nguồn gốc (bỏ qua request ngoài như Google Sheet hoặc Google Input Tools)
  if (url.origin !== self.location.origin) return;

  // Bỏ qua Vite HMR / WebSocket nội bộ khi dev
  if (url.pathname.includes('/@vite') || url.pathname.includes('/__vite')) return;

  // Dữ liệu nét chữ (/hanzi-data/) và bộ nhận diện (/data/mmah.json): ưu tiên cache trước để dùng offline nhanh
  if (url.pathname.includes('/hanzi-data/') || url.pathname.includes('/data/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Các tài nguyên ứng dụng: ưu tiên mạng khi online để lấy bản mới, rớt mạng thì dùng cache
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (req.mode === 'navigate' || url.pathname.includes('/assets/'))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});

// Nhận lệnh hiển thị thông báo nhắc học từ trang chính
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'SHOW_REMINDER') return;
  self.registration.showNotification(data.title || 'Đến giờ học tiếng Trung rồi!', {
    body: data.body || 'Hãy dành vài phút ôn từ vựng và luyện viết chữ Hán hôm nay.',
    icon: './icons/icon-192.svg',
    badge: './icons/icon-192.svg',
    tag: 'hanzi-daily-reminder',
    renotify: true,
    data: { url: './' },
  });
});

// Khi người dùng bấm vào thông báo thì mở lại hoặc focus tab ứng dụng
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./');
      return undefined;
    })
  );
});
