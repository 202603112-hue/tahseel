/* تحصيل — service worker
   بيخزن هيكل التطبيق وملفاته عشان يفتح بدون نت، وبيستنى إذن الصفحة
   قبل ما ياخد مكان النسخة القديمة (عشان مفيش تحديث في السكوت). */
var CACHE = 'tahseel-2026-12-14h';
var ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/style.css',
  './assets/js/ui.js',
  './assets/js/seed-moamin.js',
  './assets/js/sb.js',
  './assets/js/api.js',
  './assets/js/app.js',
  './assets/js/report.js',
  './assets/js/history.js',
  './assets/js/import.js',
  './assets/js/owner.js',
  './assets/icons/icon.svg'
];

// بنخزّن كل ملف لوحده: ملف ناقص واحد ما يكسرش تثبيت الـ service worker كله
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (url) {
      return c.add(new Request(url, { cache: 'reload' })).catch(function () { return null; });
    }));
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  // طلبات الباك إند (دخول/بيانات/صور/دوال) عمرها ما تتخزن في الكاش:
  // البيانات ليها نسخة محلية في التطبيق نفسه، والكاش هنا بيخزّن هيكل التطبيق بس.
  var url = req.url || '';
  if (url.indexOf('/rest/v1') > -1 || url.indexOf('/auth/v1') > -1 ||
      url.indexOf('/storage/v1') > -1 || url.indexOf('/functions/v1') > -1) return;

  // أي حاجة مش من نفس الأصل (سيرفر تاني) بتسيب للشبكة
  if (req.url.indexOf(self.location.origin) !== 0) return;

  // صفحات: من الشبكة الأول، ولو مفيش نت من الكاش
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return caches.match('./index.html'); })
    );
    return;
  }

  // ملفات: من الكاش الأول مع تحديث في الخلفية
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});
