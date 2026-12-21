// Offline shell. The app is static and the engine file is immutable, so after the first
// visit everything it needs is cached; chess.com answers are network-first with a cached
// copy as the fallback, so a game list still opens on a dead connection.
const V = "chess-studio-v2";
const SHELL = ["./", "./index.html", "./style.css", "./fonts/fonts.css", "./app.js", "./coach.js", "./i18n.js",
  "./engine.js", "./analysis.js", "./sf.js", "./pieces.js", "./sample.js", "./merge.js", "./appsync.js",
  "./manifest.webmanifest", "./icon.svg",
  "./fonts/plex-ar-arabic-400.woff2", "./fonts/plex-ar-arabic-600.woff2",
  "./fonts/plex-ar-latin-400.woff2", "./fonts/plex-ar-latin-600.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
async function stale(request) {
  const c = await caches.open(V);
  // No ignoreSearch: /api/chess?path=player/a and ?path=player/b are different answers.
  // Ignoring the query string served the first player's data for every player after it.
  const hit = await c.match(request);
  const net = fetch(request).then((r) => { if (r && r.ok) c.put(request, r.clone()); return r; }).catch(() => null);
  return hit || (await net) || Response.error();
}
async function cacheFirst(request) {
  const c = await caches.open(V);
  const hit = await c.match(request);
  if (hit) return hit;
  const r = await fetch(request);
  if (r && r.ok) c.put(request, r.clone());
  return r;
}
async function netFirst(request) {
  const c = await caches.open(V);
  try {
    const r = await fetch(request);
    if (r && r.ok) c.put(request, r.clone());
    return r;
  } catch {
    const hit = await c.match(request);
    if (hit) return hit;
    throw new Error("offline");
  }
}
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "unpkg.com") { e.respondWith(cacheFirst(req)); return; }
  if (url.hostname === "api.chess.com") { e.respondWith(netFirst(req)); return; }
  if (url.pathname.includes("/api/chess")) { e.respondWith(netFirst(req)); return; } // per-player answers, never served stale
  if (url.origin === self.location.origin) { e.respondWith(stale(req)); }
});
