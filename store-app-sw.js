'use strict';
/*
 * 智取店勤務助手 離線快取 Service Worker
 * - 頁面（navigate）：網路優先，離線時回傳快取的 index.html。
 * - 同網域靜態檔（css/js/vendor/assets）：先回快取、背景更新（stale-while-revalidate）。
 * - 跨網域（Supabase、Google）一律不攔截。
 * 發版時：同步修改 VERSION 與 index.html 內所有 ?v= 版本參數（tools/bump-version.py 會一起處理）。
 */
const VERSION = '8.8.0';
const CACHE_PREFIX = 'store-report-v8-app-';
const CACHE_NAME = CACHE_PREFIX + VERSION;
const V = '?v=' + VERSION;
const PRECACHE = [
  './index.html',
  'css/app.css' + V,
  'css/v84.css' + V,
  'css/report-flow.css' + V,
  'css/settings.css' + V,
  'js/profile.js' + V,
  'js/google-backup.js' + V,
  'js/app.js' + V,
  'js/cloud-sync.js' + V,
  'js/duty-rules.js' + V,
  'js/report-flow.js' + V,
  'js/duty-rules-editor.js' + V,
  'js/settings-home.js' + V,
  'js/ui-v84.js' + V,
  'vendor/xlsx-js-style-1.2.0.bundle.js',
  'vendor/jspdf-2.5.2.umd.min.js',
  'vendor/jsbarcode-3.11.6.all.min.js',
  'assets/img/qr-paper-bochen.jpg',
  'assets/img/qr-paper-libao.jpg',
  'assets/img/qr-paper-beiyi.png',
  'assets/img/qr-paper-wanhe.png',
  'assets/img/qr-paper-muzha3.png',
  'assets/img/qr-paper-jingzhuan.png',
  'assets/img/sop-default.webp'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(PRECACHE.map(url => cache.add(new Request(url, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL('./', self.location.href).pathname;
  if (!url.pathname.startsWith(scope)) return;

  const isAppShell = url.pathname === scope || url.pathname === scope + 'index.html';
  if (request.mode === 'navigate') {
    if (!isAppShell) return; // 其他頁面不混用主程式快取
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put('./index.html', response.clone()));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(cache =>
      cache.match(request).then(cached => {
        const network = fetch(request)
          .then(response => { if (response.ok) cache.put(request, response.clone()); return response; })
          .catch(() => cached);
        return cached || network;
      })
    )
  );
});
