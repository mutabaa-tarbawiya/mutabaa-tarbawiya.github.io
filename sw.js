/* Service Worker — المتابعة التربوية. يُولَّد الإصدار وقائمة الملفات أثناء البناء. */
const VERSION = '4af1d88a7f1d';
const PREFIX = 'mutabaa-'; // النسخة الأصلية والتجريبية على الموقع نفسه: لكل منهما ذاكرتها
const CACHE = `${PREFIX}${VERSION}`;
const mine = (k) => k.startsWith(PREFIX) && (PREFIX !== 'mutabaa-' || !k.startsWith('mutabaa-beta-'));
const FILES = ["./","_headers","about.html","app.css","app.js","bg.js","fonts/OFL.txt","fonts/amiri.woff","fonts/noto-naskh.woff","fonts/ui-sans-bold.woff","fonts/ui-sans-medium.woff","fonts/ui-sans-regular.woff","fonts/ui-sans-semibold.woff","google81ec3b9057f6f263.html","icon-192-v3.png","icon-192.png","icon-512-maskable-v3.png","icon-512-maskable.png","icon-512-v3.png","icon-512.png","index.html","manifest.webmanifest","noindex-gh.js","og.png","pdf.worker.min.js","privacy.html","robots.txt","sitemap.xml"];

self.addEventListener('install', (event) => {
  // تحديث تلقائي: الإصدار الجديد يتولى فور تخزينه (البيانات في IndexedDB لا تتأثر)
  // cache: 'reload' يتجاوز ذاكرة المتصفح (GitHub يحفظ الملفات 10 دقائق)، وإلا خُزّن app.js القديم تحت الإصدار الجديد
  // Cloudflare يحوّل index.html إلى «/» (و privacy.html إلى /privacy): الاستجابة المحوَّلة لا يجوز تقديمها لصفحة
  // دون إنترنت (ERR_FAILED)، فتُخزن نسخة نظيفة منها
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(FILES.map(async (f) => {
      const res = await fetch(new Request(f, { cache: 'reload' }));
      if (!res.ok) throw new Error(`${f}: ${res.status}`);
      await c.put(f, await clean(res));
    }));
    await self.skipWaiting();
  })());
});

async function clean(res) {
  if (!res || !res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE && mine(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // روابط blob:/data: (تنزيل Excel والنسخ الاحتياطية) لها أصل الصفحة نفسه: يجب ألا يعترضها SW
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return; // لا نخزن طلبات Microsoft/Google
  if (req.mode === 'navigate') {
    // الشبكة أولا للصفحة، ثم النسخة المخزنة عند انقطاع الإنترنت
    event.respondWith(fetch(req).catch(async () => {
      const page = url.pathname.endsWith('.html') ? await caches.match(req, { ignoreSearch: true }) : null;
      return clean(page ?? (await caches.match('./')) ?? (await caches.match('./index.html')));
    }));
    return;
  }
  // الملفات مُصدَرة بالبصمة: المخزن أولا
  event.respondWith(caches.match(req).then((hit) => (hit ? clean(hit) : fetch(req))));
});

// جاهزية الإشعارات (تُفعَّل في المرحلة الخامسة)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url ?? './';
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const c of list) { c.navigate(target); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});

// تنبيه تلاميذ اليوم في الخلفية: يوقظ Chrome التطبيق المثبت دوريا (توقيته بيد المتصفح)
try { importScripts('./bg.js'); } catch { /* نسخة دون تنبيهات الخلفية */ }
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'digest' && self.mutabaaBg) event.waitUntil(self.mutabaaBg.run().catch(() => undefined));
});
