// AZM Release-Kandidat Service Worker jabby-v95 – ERZEUGT von scripts/build-sw-release.mjs, nicht von Hand ändern.
// AKTIV als ./sw.js (scripts/release-activate.mjs, App 2.0-beta.20). Nicht von Hand ändern; Rollback nur mit neuer Version.
// Verhalten gegenüber sw.js (jabby-v72) – Details in audit/AZM_N2_SW_RELEASE.md:
//  B1 Installation: Pflichtdateien (HTML, Manifest, CSS, JS) atomar per addAll; optionale Bilder/Schriften einzeln
//     (ein fehlendes Bild bricht die Installation nicht mehr ab).
//  B2 Versionstreue: vorgeladene Dateien werden aus dem Cache DIESER Version geliefert, ohne Hintergrund-Auffrischung
//     (keine Mischstände alter/neuer Module). Neue Dateien kommen nur über eine neue VERSION.
//  B3 Laufzeit-Cache nur für gleiche Herkunft, GET, Antwort 200/basic, ohne Authorization-Header und ohne "no-store".
//     Fremde Herkunft (Supabase, KI, OpenFoodFacts) wird nie gecacht – wie bisher (Ausnahme: Übungsbilder, B6).
//  B4 Offline-Rückfall auf index.html NUR für Navigationen; fehlende Module/Bilder liefern einen Netzfehler statt HTML.
//  B5 Medien (anim/, bg/) liegen in einem versionsübergreifenden Cache (MEDIA_CACHE) und bleiben nach Updates offline nutzbar.
//  B6 Übungsbilder (raw.githubusercontent.com/*.jpg) unverändert im DEMO_CACHE.
//  B7 Aktivierung: alle anderen Caches werden gelöscht – außer DEMO_CACHE und MEDIA_CACHE (wie bisher, plus Medien).
//  B8 Nachricht {type:'GET_VERSION'} → Antwort {version} (nur Diagnose/Verifikation, keine Steuerung).
//  B9 NEU: push → showNotification({title, body, url} wie von supabase/functions/push und reminders gesendet);
//     notificationclick → vorhandenes App-Fenster fokussieren oder App öffnen (nur URLs innerhalb des Scopes).
//     sw.js (v72) hat KEINEN push-Handler: Chrome zeigt dann eine Ersatzmeldung, Safari/iOS kündigt das Abo nach
//     stummen Pushes. Ohne B9 funktionieren Erinnerungen/Buddy-Pushes auf iOS nicht zuverlässig.
const VERSION = 'jabby-v95';
const REQUIRED = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/aiplan.js',
  'js/app.js',
  'js/azm-coach-cards.js',
  'js/azm-coach-ui.js',
  'js/azm-coach/goals.js',
  'js/azm-coach/index.js',
  'js/azm-coach/progress.js',
  'js/azm-coach/recommend.js',
  'js/azm-coach/stagnation.js',
  'js/azm-coach/time-budget.js',
  'js/azm-coach/week-review.js',
  'js/azm-coach/week.js',
  'js/azm-engine-ui.js',
  'js/azm-integration.js',
  'js/azm-safety-core.browser.generated.js',
  'js/barcode.js',
  'js/beta-config.js',
  'js/beta-seed.js',
  'js/boxing-art.js',
  'js/boxing-core.js',
  'js/boxing.js',
  'js/buddy.js',
  'js/catalog.js',
  'js/cloud.js',
  'js/coach.js',
  'js/demos.js',
  'js/engine-today.js',
  'js/exercise-db.js',
  'js/exercise-media.js',
  'js/health-consistency.js',
  'js/health-import.js',
  'js/insights.js',
  'js/legal.js',
  'js/mealplan.js',
  'js/n1-dev-config.js',
  'js/n2-dev-config.js',
  'js/nutrition-check.js',
  'js/nutrition-engine-ui.js',
  'js/nutrition-engine/ai-nutrition.js',
  'js/nutrition-engine/allergens.js',
  'js/nutrition-engine/bridge.js',
  'js/nutrition-engine/contracts.js',
  'js/nutrition-engine/energy.js',
  'js/nutrition-engine/foods.data.js',
  'js/nutrition-engine/foods.js',
  'js/nutrition-engine/index.js',
  'js/nutrition-engine/knowledge.js',
  'js/nutrition-engine/meals.js',
  'js/nutrition-engine/sim-foods.js',
  'js/nutrition-engine/targets.js',
  'js/nutrition-engine/trend.js',
  'js/nutrition-rules.js',
  'js/nutrition-safety.js',
  'js/nutrition.js',
  'js/p02-dev-config.js',
  'js/p1-dev-config.js',
  'js/p6-dev-config.js',
  'js/p6-preview.js',
  'js/p6-preview/fixtures.js',
  'js/p6-preview/sim-catalog.js',
  'js/p7-dev-config.js',
  'js/photos.js',
  'js/request-guard.js',
  'js/safety-capture.js',
  'js/safety-check-ui.js',
  'js/safety-dev-config.js',
  'js/safety-gate.js',
  'js/safety-local-store.js',
  'js/safety-profile-ui.js',
  'js/safety-server-sync.js',
  'js/store.js',
  'js/sync-engine.js',
  'js/template.js',
  'js/training-engine/adaptation.js',
  'js/training-engine/ai-adapter.js',
  'js/training-engine/ai-interface.js',
  'js/training-engine/candidates.js',
  'js/training-engine/cardio.js',
  'js/training-engine/contracts.js',
  'js/training-engine/history.js',
  'js/training-engine/index.js',
  'js/training-engine/performance.js',
  'js/training-engine/planner.js',
  'js/training-engine/policy.js',
  'js/training-engine/progression.js',
  'js/training-engine/timeline.js',
  'js/training-validator.js',
  'js/ui.js',
  'js/vendor/supabase.js',
];
const OPTIONAL = [
  'fonts/outfit.woff2',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/logo.png',
  'icons/logo-light.png',
  'icons/logo-stack.png',
  'fonts/manrope.woff2',
  'fonts/montserrat.woff2',
  'icons/hero.jpg',
];
const DEMO_CACHE = 'jabby-demos';
const DEMO_HOST = 'raw.githubusercontent.com';
const MEDIA_CACHE = 'jabby-media';
const MEDIA_RE = /\/(anim|bg)\/[^?#]+\.(jpe?g|png|webp)$/;

const fresh = (f) => new Request(f, { cache: 'reload' });

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(REQUIRED.map(fresh)); // atomar: fehlt eine Pflichtdatei, bleibt die alte Version aktiv
    await Promise.all(OPTIONAL.map((f) => fetch(fresh(f)).then((res) => (res.ok ? c.put(f, res) : null)).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== DEMO_CACHE && k !== MEDIA_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'GET_VERSION' && e.ports && e.ports[0]) e.ports[0].postMessage({ version: VERSION });
});

self.addEventListener('push', (e) => {
  /** @type {{title?: string, body?: string, url?: string}} */
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'AZM', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || '' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const scope = self.registration.scope;
  const raw = e.notification.data && e.notification.data.url;
  const target = typeof raw === 'string' && raw.startsWith(scope) ? raw : scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => c.url.startsWith(scope));
    return open ? open.focus() : self.clients.openWindow(target);
  }));
});

/** Darf diese Antwort in einen Cache? @param {Request} req @param {Response} res */
function cacheable(req, res) {
  if (!res || res.status !== 200 || res.type !== 'basic') return false;
  if (req.headers.has('authorization') || req.headers.has('range')) return false;
  const cc = (res.headers.get('cache-control') || '').toLowerCase();
  return !cc.includes('no-store');
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Übungsbilder: einmal laden, dann aus dem Cache (auch offline im Studio). Unverändert.
  if (url.host === DEMO_HOST && /\.jpg$/.test(url.pathname)) {
    e.respondWith(caches.open(DEMO_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  if (url.origin !== location.origin) return; // API/Supabase/KI: nie über den Service Worker
  if (MEDIA_RE.test(url.pathname)) {
    e.respondWith(caches.open(MEDIA_CACHE).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (cacheable(req, res)) await c.put(req, res.clone()).catch(() => {});
      return res;
    }));
    return;
  }
  const navigate = req.mode === 'navigate';
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (cacheable(req, res)) c.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      if (navigate) return (await c.match('index.html')) || (await c.match('./')) || Response.error();
      return Response.error();
    }
  }));
});
