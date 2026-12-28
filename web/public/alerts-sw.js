// Shows Threat City alert notifications and opens the page each one points to.
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "Threat City", body: event.data ? event.data.text() : "" }; }
  const url = typeof d.url === "string" && d.url.startsWith("https://threat-city-africa.ikeobi31.workers.dev") ? d.url : "https://threat-city-africa.ikeobi31.workers.dev/";
  event.waitUntil(self.registration.showNotification(d.title || "Threat City", { body: d.body || "", icon: "/icon.svg", data: { url } }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data && event.notification.data.url ? event.notification.data.url : "/"));
});
// Installing the site from the browser (22 Dec): keep the home page so the app opens without signal,
// and always try the network first so the desk is never shown stale while online.
const SHELL = "tc-shell-v1";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.add("/")).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("tc-shell-") && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match("/").then((r) => r || Response.error())));
});
