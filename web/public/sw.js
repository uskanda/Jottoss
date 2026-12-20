// 最小の Service Worker。
// - 画面は Next.js の静的書き出し。/_next/static/ の下は名前に版が入り中身が変わらないので、前回の分を先に使う。
// - それ以外の画面のファイルはネットワークを優先し、つながらないときだけ前回の分を出す。開いたことのない画面は、今やるの画面で代える。
// - API は扱わない。オフラインで入れたタスクは、画面の側（送信待ち）が端末に置いて後で送る。
// - 週次レビューの通知も受ける。サーバーは本文の無いプッシュを送るので、文言はここで決める。
const CACHE = "jottoss-shell-v5";
const SHELL = ["/", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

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

function remember(request, res) {
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((res) => remember(request, res))));
    return;
  }
  event.respondWith(
    fetch(request)
      .then((res) => remember(request, res))
      .catch(async () => (await caches.match(request)) ?? (request.mode === "navigate" ? caches.match("/") : undefined)),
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
      if (open) return open.navigate("/review").then((w) => (w ?? open).focus());
      return self.clients.openWindow("/review");
    }),
  );
});
