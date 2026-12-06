self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : { unread: 1, title: "Little Temptation", body: "New message" };
  const unread = Number(data.unread) || 0;
  // Not chat messages: their own tag, a normal alert sound, no message chime or badge.
  const quiet = data.kind === "morning" || data.kind === "away" || data.kind === "recap" || data.kind === "match";
  const nudge = data.kind === "nudge";
  const call = data.kind === "call";
  event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!quiet && !call) windows.forEach((client) => client.postMessage({ type: "message-note" }));
      await Promise.all([
        self.registration.showNotification(data.title || "Little Temptation", {
          body: data.body || "New message",
          icon: data.icon || "/app-icon-192.png",
          badge: "/app-icon-192.png",
          tag: quiet || nudge || call || data.kind === "daily" ? `lt-${data.kind}` : "lt-message",
          renotify: true,
          silent: quiet || nudge || call ? false : windows.length > 0,
          vibrate: call ? [400, 200, 400, 200, 400, 200, 400] : nudge ? [80, 60, 80, 60, 220] : undefined,
          requireInteraction: call || undefined,
          data: { url: "/" },
        }),
        !quiet && !call && unread > 0 && navigator.setAppBadge ? navigator.setAppBadge(unread) : Promise.resolve(),
      ]);
    })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (windows[0]) {
      await windows[0].focus();
      return;
    }
    await self.clients.openWindow("/");
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "clear-badge" && navigator.clearAppBadge) {
    event.waitUntil(navigator.clearAppBadge());
  }
});

// Take over straight away after an update.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Network first, always (chat must be live). If the phone is offline when the
// app is opened, show a friendly page instead of the browser's error.
const OFFLINE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Little Temptation</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#FFE4F1;color:#1a1a1a;font-family:system-ui,sans-serif;text-align:center;padding:24px">
<div><div style="font-size:56px">💗</div><h1 style="margin:8px 0">You're offline</h1><p>Your messages are safe. Connect to the internet and try again.</p>
<button onclick="location.reload()" style="border:0;border-radius:999px;padding:12px 20px;background:#1a1a1a;color:#fff;font:inherit">Try again</button></div></body></html>`;

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() => new Response(OFFLINE_PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } })),
  );
});
