// Shows Threat City alert notifications and opens the page each one points to.
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "Threat City", body: event.data ? event.data.text() : "" }; }
  const url = typeof d.url === "string" && d.url.startsWith("https://threat-city-africa.vercel.app") ? d.url : "https://threat-city-africa.vercel.app/";
  event.waitUntil(self.registration.showNotification(d.title || "Threat City", { body: d.body || "", icon: "/icon.svg", data: { url } }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data && event.notification.data.url ? event.notification.data.url : "/"));
});
