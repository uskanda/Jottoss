// 最小の Service Worker。画面のファイルはネットワークを優先し、つながらないときだけ前回の分を出す。
// 週次レビューの通知も受ける。サーバーは本文の無いプッシュを送るので、文言はここで決める。
// API は扱わない。オフラインで入れたタスクは、画面の側（app.js の送信待ち）が端末に置いて後で送る。
const CACHE = "jottoss-shell-v4";
const SHELL = ["/", "/style.css", "/app.js", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request)),
  );
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.showNotification("今週のレビュー", {
      body: "寝かせたタスクから、数件だけ見直しませんか。",
      icon: "/icon-192.png",
      tag: "weekly-review", // 同じ週に何度届いても1つにまとめる
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === location.origin);
      if (open) return open.navigate("/#/review").then((w) => (w ?? open).focus());
      return self.clients.openWindow("/#/review");
    }),
  );
});
