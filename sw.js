const CACHE = "iga-shell-v2-rc7-push45";
self.addEventListener("push",event=>{
 let d={}
 try{d=event.data.json()}catch{}
 const body=d.kind==="test"?"Проверка пройдена. Уведомления работают.":[d.kind==="med"?"Проверьте расписание и отметки приёма.":"",d.exam?"Скоро обследование. Откройте план.":""].filter(Boolean).join(" ")
 event.waitUntil(self.registration.showNotification("IgA",{body:body||"Откройте дневник",icon:new URL("icon192.png",self.registration.scope).href}))
})
self.addEventListener("notificationclick",event=>{
 event.notification.close()
 event.waitUntil((async()=>{
 const url=self.registration.scope
 const windows=await self.clients.matchAll({type:"window"})
 const existing=windows.find(w=>w.url===url)
 if(existing)return existing.focus()
 return self.clients.openWindow(url)
 })())
})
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

