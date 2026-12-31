const CACHE = "iga-shell-v2-rc7-pair101";
const unreadCache="iga-unread-v1"
let badgeTask=Promise.resolve()
function badge(action,id,route=""){
 return badgeTask=badgeTask.then(async()=>{
   if(action==="complete"){
     const matches=new Set(id);
     const shown=await self.registration.getNotifications?.().catch(()=>[])||[];
     const cache=await caches.open(unreadCache);
     for(const n of shown){
       if(!matches.has(n.data?.route))continue;
       n.close();
       if(n.data.id)await cache.delete(new URL("unread/"+n.data.id,self.registration.scope).href);
     }
     for(const request of await cache.keys()){
       const response=await cache.match(request);
       if(response&&matches.has(await response.text()))await cache.delete(request);
     }
   }
   if(!self.navigator?.setAppBadge)return
   const cache=await caches.open(unreadCache)
   const key=new URL("unread/"+id,self.registration.scope).href
   if(action==="add")await cache.put(key,new Response(route||"1"))
   if(action==="read"&&id)await cache.delete(key)
   if(action==="clear")await caches.delete(unreadCache)
   const n=action==="clear"?0:(await cache.keys()).length
   if(n)await self.navigator.setAppBadge(n)
   else await self.navigator.clearAppBadge()
 }).catch(()=>{})
}
self.addEventListener("message",e=>{
 if(e.data?.type==="iga-test-pair"){
   const r=["test-monitor","test-med"]
   e.waitUntil(badge("complete",r).then(()=>Promise.allSettled(r.map(async(route,i)=>{
     const id=self.crypto.randomUUID()
     await self.registration.showNotification("IgA · Тест · "+(i?"Лекарства":"Мониторинг"),{tag:route,
       body:(i?"Лекарства":"Мониторинг")+" · Проверка отметок на странице «Сегодня».",
       data:{route,id},icon:new URL("icon192.png",self.registration.scope).href})
     await badge("add",id,route)
   }))).then(results=>e.ports?.[0]?.postMessage(results.reduce((m,x,i)=>x.status==="fulfilled"?m|(1<<i):m,0))))
 }
 if(e.data==="iga-read-all")e.waitUntil(badge("clear"))
 if(e.data?.type==="iga-completed"&&Array.isArray(e.data.routes))
   e.waitUntil(badge("complete",e.data.routes.filter(r=>r==="test-med"||r==="test-monitor"||/^(monitor|med)@\d{4}-\d\d-\d\d@\d\d:\d\d$/.test(r))).then(()=>e.ports?.[0]?.postMessage(true)))
})
self.addEventListener("push",event=>{
 let d={}
 try{d=event.data.json()}catch{}
 const route=/^(?:chat|chatguest@[a-f0-9-]{36}|iqos|(med|monitor|routine)@\d{4}-\d\d-\d\d@\d\d:\d\d|(stock|exam)@[\w-]{1,128}|(done|partial|duplicate|linked|review)@[a-f0-9]{64}@(pdf|jpg|png)@\d+)$/.test(d?.kind)?d.kind:""
 if(route)d.kind=route.split("@")[0]
 const body=d.kind==="test"?"Проверка пройдена. Уведомления работают.":[d.kind==="med"?"Проверьте расписание и отметки приёма.":"",d.exam?"Скоро обследование. Откройте план.":""].filter(Boolean).join(" ")
 const messages=new Map([
  ["chat","Новое сообщение. Открыть переписку."],
  ["chatguest","Новое сообщение. Открыть переписку."],
  ["iqos","Дневной лимит стиков достигнут. Откройте журнал IQOS."],
  ["exam","Скоро обследование. Откройте пункт плана."],
  ["monitor","Пора внести недостающие измерения за сегодня."],
  ["bedtime","Время сна."],
  ["routine","Событие по расписанию. Откройте дневник."],["winddown","Пора подготовиться ко сну."],
  ["stock","Запаса осталось примерно на неделю или меньше. Проверьте аптечку."],
  ["done","Документ обработан. В дневник добавлены результаты."],
  ["partial","Часть данных добавлена. Сверьте документ в помощнике."],
  ["duplicate","Документ уже есть. Повторная запись не создана."],
  ["linked","PDF привязан к существующей записи."],
  ["review","Документ требует проверки. Откройте помощника."]
 ])
 const id=self.crypto?.randomUUID?.()||String(Date.now())
 const title=/^(med|monitor|routine)@/.test(route)?"IgA · "+route.slice(-5):"IgA"
 event.waitUntil(Promise.all([self.registration.showNotification(title,{data:{route,id},body:messages.get(d.kind)||body||"Откройте дневник",icon:new URL("icon192.png",self.registration.scope).href}),badge("add",id,route)]))
})
self.addEventListener("notificationclick",event=>{
 event.notification.close()
 event.waitUntil(badge("read",event.notification.data?.id))
 event.waitUntil((async()=>{
 const url=self.registration.scope,route=event.notification.data?.route?.startsWith("test-")?"":event.notification.data?.route
 const windows=await self.clients.matchAll({type:"window"})
 if(route?.startsWith("chatguest@")){
   const link=route.split("@")[1];
   const guest=windows.find(w=>new URL(w.url).searchParams.get("doctor")==="guest"&&new URL(w.url).hash==="#"+link);
   if(guest){await guest.focus();guest.postMessage({type:"iga-reminder",route});return}
   return self.clients.openWindow(url+"?doctor=guest&reminder=chat#"+link)
 }
 const existing=windows.find(w=>w.url===url||w.url.startsWith(url+"?reminder=")||w.url.startsWith(url+"#notice="))
 if(existing){
   await existing.focus()
   if(route)existing.postMessage({type:"iga-reminder",route})
   return
 }
 return self.clients.openWindow(route?url+(/^(med|monitor|routine)@/.test(route)?"?reminder=":"#notice=")+encodeURIComponent(route):url)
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

