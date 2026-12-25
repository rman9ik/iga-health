const CACHE = "iga-shell-cloud-7cfdb3a7fc6f1c80";
const files = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json",
  "./icon192.png",
  "./icon512.png",
  "./vendor/auth.js",
  "./src/config.js",
  "./src/db.js",
  "./src/cloud.js",
  "./src/model.js",
  "./src/backup.js",
  "./src/recognition.js",
];
const urls = new Set(files.map((f) => new URL(f, self.location.href).href));
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) =>
        c.addAll(files.map((f) => new Request(f, { cache: "reload" }))),
      ),
  ),
);
self.addEventListener("message", (e) => {
  if (e.data === "activate") e.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate") url.search = "";
  if (!urls.has(url.href)) return;
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(url.href))
      .then((r) => r || fetch(e.request)),
  );
});
