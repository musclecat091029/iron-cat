// 근냥이짐 오프라인 캐시 (앱 셸). 파일을 바꿔 배포하면 VERSION을 올리세요.
const VERSION = 'ironcat-v1.4.0';
const SHELL = ['./', 'index.html', 'cloud.js', 'groups.js', 'community.js', 'firebase-config.js', 'manifest.webmanifest', 'assets/hero.webp', 'assets/mascot.webp', 'assets/head.webp', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/fonts/bebas-neue.woff2', 'assets/fonts/jetbrains-mono-latin-400-normal.woff2', 'assets/fonts/jetbrains-mono-latin-600-normal.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Firebase 로그인·DB 통신과 그 밖의 외부 요청은 건드리지 않음
  if (url.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|www\.gstatic\.com/.test(url.host)) return;
  if (url.pathname.startsWith('/__/') || url.pathname.startsWith('/.netlify/')) return;
  if (req.mode === 'navigate') { // 페이지: 네트워크 우선, 실패 시 캐시
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put('index.html', c)); return r; }).catch(() => caches.match('index.html')));
    return;
  }
  // 앱 코드(js·json·manifest): 항상 새 버전 우선, 오프라인일 때만 캐시
  if (url.origin === location.origin && /\.(js|json|webmanifest)$/.test(url.pathname)) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; }).catch(() => caches.match(req)));
    return;
  }
  // 이미지·폰트 등: 캐시 우선, 없으면 네트워크 후 저장
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok && (url.origin === location.origin || /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|www\.gstatic\.com/.test(url.host))) { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); }
    return r;
  }).catch(() => hit)));
});

// 백그라운드 알림(웹 푸시)
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || '근냥이짐', {
    body: d.body || '근냥이가 기다리고 있어요!', tag: d.tag || 'ironcat', renotify: true,
    icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', data: { url: d.url || './#home' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    for (const w of ws) if (w.url.startsWith(self.registration.scope)) { if ('navigate' in w) w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
