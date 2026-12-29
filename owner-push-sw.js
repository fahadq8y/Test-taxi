// FCM data messages only. Never fetch account data or use a payload URL here.
const opaque = (id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
self.addEventListener("push", (event) => {
  let id;
  try {
    id = event.data.json().data.ownerAlert;
  } catch {
    return;
  }
  if (!opaque(id)) return;
  event.waitUntil(
    self.registration.showNotification("White Horse", {
      body: "عندك إشعار خاص. افتح لوحة المالك للمراجعة.",
      lang: "ar",
      dir: "rtl",
      tag: "owner-" + id,
      renotify: false,
      data: { id },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  const id = event.notification.data?.id;
  event.notification.close();
  if (!opaque(id)) return;
  event.waitUntil(
    self.clients.openWindow(
      new URL("/owner-dashboard.html#notice=" + id, self.location.origin).href,
    ),
  );
});
