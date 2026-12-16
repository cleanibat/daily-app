// Boucle — service worker : coque hors ligne + notifications push.
const CACHE = "boucle-v10";
const SHELL = ["./", "index.html", "style.css?v=10", "app.js?v=10", "manifest.webmanifest", "icons/boucle-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // réseau d'abord (toujours la dernière version), cache si hors ligne
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match("index.html"))));
});
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch { d = { title: "Boucle", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Boucle", { body: d.body || "", icon: "icons/boucle-192.png", badge: "icons/boucle-192.png", data: { url: d.url || "./" }, tag: "boucle" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => { for (const w of ws) if ("focus" in w) return w.focus(); return clients.openWindow(e.notification.data?.url || "./"); }));
});
