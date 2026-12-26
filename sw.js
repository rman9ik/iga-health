const CACHE = "iga-shell-v2-rc7-route49";
self.addEventListener("push",event=>{
 let d={}
 try{d=event.data.json()}catch{}
 const route=/^(med|monitor)@\d{4}-\d\d-\d\d@\d\d:\d\d$/.test(d?.kind)?d.kind:""
 if(route)d.kind=route.split("@")[0]
 const body=d.kind==="test"?"Проверка пройдена. Уведомления работают.":[d.kind==="med"?"Проверьте расписание и отметки приёма.":"",d.exam?"Скоро обследование. Откройте план.":""].filter(Boolean).join(" ")
 const messages=new Map([
  ["monitor","Пора внести недостающие измерения за сегодня."],
  ["bedtime","Время сна."],
  ["winddown","Пора подготовиться ко сну."],
  ["stock","Запаса осталось примерно на неделю или меньше. Проверьте аптечку."],
  ["done","Документ обработан. В дневник добавлены результаты."],
  ["partial","Часть данных добавлена. Сверьте документ в помощнике."],
  ["duplicate","Документ уже есть. Повторная запись не создана."],
  ["linked","PDF привязан к существующей записи."],
  ["review","Документ требует проверки. Откройте помощника."]
 ])
 event.waitUntil(self.registration.showNotification(route?"IgA · "+route.slice(-5):"IgA",{data:{route},body:messages.get(d.kind)||body||"Откройте дневник",icon:new URL("icon192.png",self.registration.scope).href}))
})
self.addEventListener("notificationclick",event=>{
 event.notification.close()
 event.waitUntil((async()=>{
 const url=self.registration.scope,route=event.notification.data?.route
 const windows=await self.clients.matchAll({type:"window"})
 const existing=windows.find(w=>w.url===url||w.url.startsWith(url+"?reminder="))
 if(existing){
   await existing.focus()
   if(route)existing.postMessage({type:"iga-reminder",route})
   return
 }
 return self.clients.openWindow(route?url+"?reminder="+encodeURIComponent(route):url)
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

