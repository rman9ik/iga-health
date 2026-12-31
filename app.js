import { AuthClient, qrcode } from "./vendor/auth.js";
import { appointment, cleanText } from "./src/recognition.js";
import { project, publishable } from "./src/config.js";
import { openDiary } from "./src/db.js";
import { sync, cloud } from "./src/cloud.js";
import {
  check,
  validate,
  validateSharedMetadata,
  change,
  same,
  sha,
  snapshot,
  flatten,
  resolve,
  blocked,
  scheduled,
  takenDays,
  dailyPlan,
  courseStatus,
  labels,
  hex,
  id,
  labMime,
  labDocumentLimit,
  checkLabDocument,
  labDocumentBytes,
  encodeLabDocument,
} from "./src/model.js";
import {
  archive,
  preview,
  limit,
  showPairs,
  describeField,
} from "./src/backup.js";
const $ = (s) => document.querySelector(s);
const main = $("#main"),
  sessionKey = "iga-auth-v2",
  remembered = "iga-offline-owner";
const labObjectUrls = new Set();
let db,
  rows = [],
  data,
  keys,
  tab = "today",
  page = 0,
  wellnessPeriod = "day",
  wellnessDetails = [],
  labMetric = "",
  day = today(),
  calendarDay = day,
  busy = false,
  dirty = false,
  working = false,
  error = "",
  last,
  attempt = 0,
  timer,
  rerun = false;
let email = "",
  verified = false,
  local = false,
  recovering = false,
  expired = false;
const configured = /^sb_publishable_[a-zA-Z0-9_-]{15,}$/.test(publishable);
const doctorMode = new URLSearchParams(location.search).get("doctor");
const doctor = ["1", "live", "guest"].includes(doctorMode);
let pendingReminder=new URLSearchParams(location.search).get("reminder")
if(!doctor&&location.hash.startsWith("#notice=")){
  pendingReminder=new URLSearchParams(location.hash.slice(1)).get("notice")
  history.replaceState(null,"",location.pathname)
}
let cardTarget=""
function markDestination(card,record){
  if(cardTarget&&keys.get(record)===cardTarget)card.dataset.destination="yes"
}
async function documentResult(route){
  const [kind,digest,ext,count]=route.split("@")
  const owner=db
  const dialog=labDialog("Результат обработки")
  dirty=true
  dialog.addEventListener("close",()=>{if(db===owner)dirty=false},{once:true})
  el("p",({done:"Обработано",partial:"Добавлена часть данных. Сверьте остальные строки.",duplicate:"Дубликат",linked:"PDF привязан к записи",review:"Требуется проверка"})[kind]+" · Добавлено результатов: "+count,dialog)
  btn("К заявке в помощнике",()=>{dialog.close();cardTarget=digest;go("inbox")},dialog)
  const status=el("p","Загружаю оригинал…",dialog)
  const active=()=>db===owner&&dialog.open&&dialog.isConnected&&!expired
  try{
    const mime=Object.keys(labMime).find(m=>labMime[m]===ext)
    const bytes=await cloud(owner.owner,auth,active).downloadLab(digest,mime)
    if(!active())return
    const url=URL.createObjectURL(new Blob([bytes],{type:mime}))
    labObjectUrls.add(url)
    dialog.addEventListener("close",()=>{URL.revokeObjectURL(url);labObjectUrls.delete(url)},{once:true})
    const link=el("a","Открыть оригинал · "+ext.toUpperCase(),dialog)
    link.href=url;link.target="_blank";link.rel="noopener noreferrer"
    status.remove()
    if(ext!=="pdf"){el("img",undefined,dialog).src=url;return}
    const pdf=await import("./vendor/pdf.js")
    pdf.GlobalWorkerOptions.workerSrc=new URL("./vendor/pdf.worker.js",import.meta.url).href
    const task=pdf.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useWasm:false,maxImageSize:20000000})
    dialog.addEventListener("close",()=>task.destroy(),{once:true})
    const doc=await task.promise
    if(!active()){await task.destroy();return}
    const first=await doc.getPage(1)
    const view=first.getViewport({scale:1000/Math.max(first.getViewport({scale:1}).width,first.getViewport({scale:1}).height)})
    const canvas=el("canvas",undefined,dialog)
    canvas.width=view.width;canvas.height=view.height;canvas.style.width="100%"
    if(doc.numPages>1)el("small","Страница 1 из "+doc.numPages+" · Все страницы доступны в оригинале",dialog)
    await first.render({canvasContext:canvas.getContext("2d"),viewport:view}).promise
  }catch{
    if(active())status.isConnected?status.textContent="Не удалось загрузить оригинал. Проверьте подключение и заявку.":el("p","Для просмотра откройте оригинал.",dialog)
  }
}
function openReminder(){
  if(!pendingReminder||doctor||local||expired||!db||!data||busy||dirty||document.querySelector("dialog[open]"))return
  const route=pendingReminder
  if(route==="chat"){pendingReminder=null;go("chat");return}
  if(route==="iqos"){pendingReminder=null;go("iqos");return}
  if(route==="demo-med"||route==="demo-monitor"){
    pendingReminder=null
    quickReminder(route.slice(5),today(),"00:00",true)
    return
  }
  if(/^(stock|exam)@[\w-]{1,128}$/.test(route)){
    if(!rows.length&&!verified)return
    pendingReminder=null
    const [type,id]=route.split("@")
    cardTarget=(type==="stock"?"stock:":"lab:")+id
    go(type==="stock"?"stock":"lab")
    const card=main.querySelector('[data-destination="yes"]')
    cardTarget=""
    if(!card){note("Запись не найдена. Проверьте синхронизацию.");return}
    const panel=card.closest("details")
    if(panel)panel.open=true
    card.style.outline="2px solid #9076ed";card.tabIndex=-1;card.focus({preventScroll:true})
    card.scrollIntoView({block:"center"})
    return
  }
  if(/^(done|partial|duplicate|linked|review)@[a-f0-9]{64}@(pdf|jpg|png)@\d+$/.test(route)){
    pendingReminder=null
    void documentResult(route)
    return
  }
  if(!/^(med|monitor|routine)@\d{4}-\d\d-\d\d@([01]\d|2[0-3]):[0-5]\d$/.test(route)){pendingReminder=null;return}
  const [kind,date,time]=route.split("@")
  if(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>today()){pendingReminder=null;return}
  if(!rows.length&&!verified)return
  pendingReminder=null
  if(new URLSearchParams(location.search).has("reminder"))history.replaceState(null,"",location.pathname)
  if(date===today()&&quickReminder(kind,date,time))return
  const item=dailyRoutine(date).find(x=>x.time===time&&x.metrics)
  if(kind==="monitor"&&(!item||routineMissing(item,date).length)){
    openMeasurements(date,item,time)
    return
  }
  day=date
  go("med")
  const targets=[...main.querySelectorAll("article")].filter(a=>a.dataset.slot===kind+time)
  for(const a of targets){a.style.outline="2px solid #9076ed";a.tabIndex=-1}
  const target=targets.find(a=>a.dataset.pending==="true")||targets[0]
  if(target){
    target.focus({preventScroll:true})
    target.scrollIntoView({block:"center"})
  }else note("Пункт на "+time+" больше не найден. Проверьте расписание.")
}
navigator.serviceWorker?.addEventListener("message",event=>{
  if(doctor&&chatSession&&event.data?.type==="iga-reminder"&&event.data.route==="chatguest@"+chatSession.link){
    if(tab!=="chat")openGuestChat();
    return;
  }
  if(event.data?.type!=="iga-reminder"||doctor||local)return
  if(dirty||document.querySelector("dialog[open]")){
    if(!confirm("Открыть напоминание? Несохранённый ввод будет потерян."))return
    document.querySelector("dialog[open]")?.close()
    dirty=false
  }
  pendingReminder=event.data.route
  openReminder()
})
const auth =
  !doctor && configured
    ? new AuthClient({
        url: project + "/auth/v1",
        headers: { apikey: publishable },
        storageKey: sessionKey,
        persistSession: true,
        autoRefreshToken: true,
        flowType: "pkce",
        detectSessionInUrl: false,
        fetch: (url, options) =>
          fetch(url, { ...options, cache: "no-store", redirect: "error" }),
      })
    : null;
function today() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Almaty",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type).value;
  return [get("year"), get("month"), get("day")].join("-");
}
function status(current = rows) {
  if (doctor) return;
  const pending = current.filter((r) => r.op).length,
    conflicts = current.filter(blocked).length;
  let state = !db
    ? "Требуется авторизация"
    : local
      ? "Локальный профиль"
      : !navigator.onLine
        ? "Нет интернета — данные сохранены локально"
        : expired
          ? "Требуется авторизация"
          : error
            ? "Ошибка синхронизации"
            : working
              ? "Синхронизация выполняется"
              : conflicts
                ? "Обнаружен конфликт"
                : pending
                  ? "Ожидается отправка"
                  : last && verified
                    ? "Синхронизировано"
                    : "Ожидание синхронизации";
  $("#state").textContent = state;
  $("#identity").textContent =
    (navigator.onLine ? "В сети" : "Нет интернета") +
    " · " +
    (db ? email || "Это устройство" : "Вход не выполнен");
  $("#details").textContent = db
    ? (local ? "Обмен отключён" : "Ожидают отправки — " + pending) +
      " · Конфликты — " +
      conflicts +
      " · Последняя синхронизация — " +
      (last
        ? new Date(last).toLocaleString("ru", { timeZone: "Asia/Almaty" })
        : "ещё не было")
    : "";
  $("#problem").textContent = error;
  $("#manual").hidden = !db || local;
  $("#manual").textContent = expired ? "Войти повторно" : "Синхронизировать";
  $("#manual").disabled = working;
  $("#logout").hidden = !db;
  $("#review").hidden = !conflicts;
  $("#review").textContent = "Разобрать конфликты (" + conflicts + ")";
}
function display(list) {
  if(!restoring && db && !doctor && !dirty && !busy && !pendingReminder &&
     main.querySelector(".lab-trends,.plan-filters,.file-tools,.directory-tabs"))
    restoring=currentPullView(scrollY);
  rows = list.sort(
    (a, b) => a.created.localeCompare(b.created) || a.key.localeCompare(b.key),
  );
  ({ data, keys } = snapshot(rows));
  status();
  render();
  reconcileReminders();
  if(pendingReminder)queueMicrotask(openReminder)
}
async function refresh(target, force = false) {
  if (!target || target !== db) return;
  const list = await target.all(),
    time = await target.last();
  if (target !== db) return;
  last = time;
  const stamps = new Map(rows.map((r) => [r.key, r.stamp]));
  const changed =
    calendarDay !== today() ||
    list.length !== rows.length ||
    list.some((r) => stamps.get(r.key) !== r.stamp);
  if (force || (changed && !dirty && !busy)) display(list);
  else {
    if (changed) $("#refresh").hidden = false;
    status(list);
  }
}
async function saveChanges(fn) {
  if (busy || !db) return;
  const target = db,
    base = rows;
  busy = true;
  main.inert = true;
  try {
    await fn(target, base);
    if (target === db) {
      await refresh(target, true);
      schedule();
    }
  } catch (e) {
    if (target === db) {
      alert(
        e.message === "stale"
          ? "Запись уже изменена. Сверьте версии и повторите ввод."
          : "Не удалось подтвердить сохранение. Проверьте свободное место, формат и резервную копию.",
      );
      await refresh(target, true);
    }
  } finally {
    busy = false;
    main.inert = false;
  }
}
function commit(fn) {
  return saveChanges(async (target, base) => {
    const before = new Map(base.map((r) => [r.key, r]));
    fn();
    const values = flatten(data, keys),
      writes = [];
    for (const key of new Set([...values.keys(), ...before.keys()])) {
      const r = before.get(key),
        v = values.get(key) ?? null;
      if (same(r?.value ?? null, v)) continue;
      if (r && blocked(r)) {
        alert("Сначала разрешите конфликт в разделе «Облако».");
        return;
      }
      writes.push(change(r, key, v));
    }
    // A background acknowledgement may change the version while a form is open.
    // Rebase only an unchanged value. Preserve the draft as a second option otherwise.
    const current = await target.all();
    const latest = new Map(current.map((r) => [r.key, r]));
    let collision = false;
    const rebased = writes.map((w) => {
      const prior = before.get(w.key),
        fresh = latest.get(w.key);
      if (prior?.stamp === fresh?.stamp) return w;
      check(fresh);
      if (!blocked(fresh) && same(prior?.value, fresh.value))
        return change(fresh, w.key, w.value);
      if (same(fresh.value, w.value)) return fresh;
      collision = true;
      return {
        ...fresh,
        alternatives: [...(fresh.alternatives || []), w.value],
        stamp: id(),
      };
    });
    await target.put(rebased, current);
    if (collision)
      alert(
        "За время ввода запись изменилась. Оба варианта сохранены в разделе «Облако».",
      );
  });
}
function schedule(delay = 350) {
  if (!db || local) return;
  clearTimeout(timer);
  timer = setTimeout(run, delay);
}
import {recognize, relatedSources} from "./src/recognition.js";
const joined = (...lists) => [...new Set(lists.flatMap(x=>(x||"").split("\n")).filter(Boolean))].join("\n");
function sourceChanges(base,key,doc,refs) {
  const prior=base.find(r=>r.key===key);
  if(prior && (!prior.value || blocked(prior))) return [];
  const value={...doc,Связи:joined(doc.Связи,...refs)};
  const changes=prior && same(prior.value,value)?[]:[change(prior,key,value)];
  const visits=refs.filter(id=>base.some(r=>r.key===id&&r.value?.["Обследование / врач"]&&!blocked(r)));
  for(const row of relatedSources(base,visits,key)){
    if(!blocked(row)) changes.push(change(row,row.key,{...row.value,sources:joined(row.value.sources,key)}));
  }
  return changes;
}
async function enrichFile(file,doc,base=[]) {
  const meta=await recognize(file,{metadata:true,day:doc.Дата,base}).catch(()=>({}));
  return {...doc,Связи:joined(doc.Связи,...(meta.refs||[])),Организация:doc.Организация||meta.organization||"",
    Описание:[meta.staff,doc.Описание||doc.Название].filter(Boolean).join(". ").slice(0,300)};
}
// Import only records already accepted by the server or reviewed by the owner.
// One origin per pass; conditional local writes protect concurrent edits.
let linking=false;
async function linkIntake(target,active){
  if(linking||doctor||busy||dirty||!active())return;
  linking=true;
  try{
    const base=await target.all(), groups=new Map();
    for(const r of base){
      const v=r.value;
      if(!r.key.startsWith("lab:")||!v||blocked(r)||v.labDocument||!v.phoneDigest||Date.parse(r.modified)<Date.parse("2026-12-26T09:55:00Z")||
        !/^[a-f0-9]{64}$/.test(v.phoneDigest)||!(v.labMeasure||v["Обследование / врач"]||v.labObservation))continue;
      const list=groups.get(v.phoneDigest)||[];
      list.push(r);groups.set(v.phoneDigest,list);
    }
    for(const [digest,list] of groups){
      const refs=list.map(r=>r.key).sort(),v=list[0].value;
      const ext=v.phoneExt||"pdf",mime=Object.keys(labMime).find(k=>labMime[k]===ext);
      if(!mime||list.some(r=>(r.value.phoneExt||"pdf")!==ext))continue;
      const key="lab:file_"+digest;
      const prior=base.find(r=>r.key===key);
      if(prior && (!prior.value||blocked(prior)))continue;
      const docs=base.filter(r=>r.value?.labDocument);
      const linked=docs.filter(r=>labDocumentLinks(r.value).some(k=>refs.includes(k)));
      if(linked.some(r=>blocked(r)))continue;
      let row=prior||linked.find(r=>r.value.intakeDigest===digest);
      const upgrade=!row&&linked.length===1&&linked[0].value.intakeDigest&&ext==="pdf"&&linked[0].value.fileMime!=="application/pdf"&&labDocumentLinks(linked[0].value).every(k=>refs.includes(k));
      if(!row&&linked.length&&!upgrade)continue;
      let doc=row?.value;
      if(!doc){
        const bytes=await cloud(target.owner,auth,active).downloadLab(digest,mime);
        if(!active()||busy||dirty)return;
        const fileData=encodeLabDocument(bytes);
        row=docs.find(r=>r.value.fileData===fileData);
        if(row)doc=row.value;
        else if(upgrade){
          row=linked[0];
          if(await sha(labDocumentBytes(row.value))!==row.value.intakeDigest)continue;
          doc={...row.value,fileMime:mime,fileData,intakeDigest:digest,"Имя файла":"IgA-"+digest.slice(0,12)+".pdf"};
        }
        else{
          const exam=list.find(r=>r.value["Обследование / врач"])?.value;
          const title=exam?.["Обследование / врач"]||v.Группа||"Лабораторные исследования";
          doc=await enrichFile(new Blob([bytes],{type:mime}),{
            labDocument:true,...(exam?{reportDocument:true}:{}),Дата:exam?.Дата||v.Дата,
            "Тип даты":"Дата документа",Название:title,Организация:"",
            Описание:exam?.consultDoctor?"Врач — "+exam.consultDoctor:title+" · "+list.map(r=>r.value.Показатель).filter(Boolean).join(", "),
            "Имя файла":"IgA-"+digest.slice(0,12)+"."+ext,intakeDigest:digest,fileMime:mime,fileData,Связи:""
          });
        }
      }
      const writes=sourceChanges(base,row?.key||key,doc,refs);
      if(!writes.length)continue;
      if(!active()||busy||dirty||doctor)return;
      await target.put(writes,base);
      if(active())schedule();
      return;
    }
  }catch{if(active())$("#notice").textContent="Не удалось связать оригинал. Проверьте очередь при следующей синхронизации."}
  finally{linking=false}
}

async function run() {
  const target = db;
  if (!target || local || !navigator.onLine || expired) {
    status();
    return;
  }
  if (working || busy) {
    rerun = true;
    return;
  }
  working = true;
  error = "";
  status();
  const active = () =>
    target === db &&
    !expired &&
    localStorage.getItem(remembered) === target.owner;
  const task = () => sync(target, cloud(target.owner, auth, active), active);
  try {
    if (navigator.locks)
      await navigator.locks.request("iga-sync-" + target.owner, task);
    else await task();
    if (target === db) {
      attempt = 0;
      verified = true;
      void updateLive(target);
      void linkIntake(target,active);
    }
  } catch (e) {
    if (target !== db) return;
    expired = e.message === "auth" || expired;
    error = expired
      ? "Войдите повторно. Локальные записи сохранены."
      : "Обмен не завершён. Очередь сохранена, повторим автоматически.";
    if (!expired)
      schedule(Math.min(300000, 2000 * 2 ** Math.min(attempt++, 8)));
  } finally {
    if (target === db) {
      working = false;
      await refresh(target);
      if (rerun) {
        rerun = false;
        schedule();
      }
    }
  }
}
$("#refresh").onclick = () => {
  if (
    !dirty ||
    confirm("Закрыть текущую форму без сохранения и загрузить изменения?")
  )
    refresh(db, true);
};
$("#manual").onclick = () => (expired ? login(true) : run());
$("#review").onclick = () => {
  tab = "account";
  refresh(db, true);
};
main.addEventListener("input", e => {
  if (!e.target.matches("[data-view-filter]")) dirty = true;
});
window.addEventListener("offline", () => status());
window.addEventListener("online", () => {
  status();
  schedule(0);
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    refresh(db);
    schedule(0);
  }
});
setInterval(() => {
  if (!document.hidden && db) {
    refresh(db);
    if (!attempt) schedule(0);
  }
}, 45000);
let epoch = 0;
function lock() {
  chatCount=0;
  savedScreens.clear();
  updateAgenda=null
  document.querySelector("#live-warning")?.remove();
  resetFiles();
  labMetric = "";
  for (const url of labObjectUrls) URL.revokeObjectURL(url);
  labObjectUrls.clear();
  epoch++;
  clearTimeout(timer);
  db?.close();
  db = null;
  rows = [];
  data = keys = null;
  email = error = "";
  last = null;
  verified = local = working = dirty = expired = rerun = false;
  attempt = 0;
  main.replaceChildren();
  $("#nav").replaceChildren();
  $("#refresh").hidden = true;
  status();
}
async function enter(owner, address = "", device = false, needsLogin = false) {
  lock();
  const current = epoch,
    store = await openDiary(owner);
  if (
    epoch !== current ||
    (needsLogin && localStorage.getItem(remembered) !== owner)
  ) {
    store.close();
    if (epoch === current) login();
    return;
  }
  db = store;
  local = device;
  expired = needsLogin;
  email = address;
  tab =
    !device &&
    !needsLogin &&
    new URLSearchParams(location.search).get("intake") === "queue"
      ? "inbox"
      : "today";
  page = 0;
  calendarDay = day = today();
  if (!device && !needsLogin) localStorage.setItem(remembered, owner);
  resumePullView();
  await refresh(store, true);
  schedule(0);
}
window.addEventListener("storage", (e) => {
  if (
    !local &&
    db &&
    ((e.key === remembered && e.newValue !== db.owner) || e.key === null)
  ) {
    lock();
    login();
  }
});
function cachedSession() {
  try {
    return JSON.parse(localStorage.getItem(sessionKey) || "null");
  } catch {
    return null;
  }
}
$("#logout").onclick = async () => {
  navigator.serviceWorker?.controller?.postMessage("iga-read-all")
  const device = local;
  if (!device && db && "serviceWorker" in navigator) {
    const token = cachedSession()?.access_token;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        if (token && navigator.onLine)
          await fetch(project + "/rest/v1/rpc/iga_push", {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(3000),
            headers: {apikey: publishable, Authorization: "Bearer " + token, "Content-Type": "application/json"},
            body: JSON.stringify({op:"off",sub:sub.toJSON()})
          }).catch(()=>{});
        await sub.unsubscribe();
      }
    } catch { /* Logout remains available offline. */ }
  }
  if (!device) localStorage.removeItem(remembered);
  lock();
  if (!device && auth) {
    const token = cachedSession()?.access_token;
    localStorage.removeItem(sessionKey);
    if (token && navigator.onLine)
      fetch(project + "/auth/v1/logout?scope=local", {
        method: "POST",
        headers: { apikey: publishable, Authorization: "Bearer " + token },
        cache: "no-store",
        redirect: "error",
      }).catch(() => {});
  }
  login();
};
function login(relogin = false) {
  const previousOwner = relogin && db?.owner;
  if (relogin) {
    lock();
  }
  main.replaceChildren();
  $("#nav").replaceChildren();
  status();
  el("h2", "Вход в дневник");
  if (auth) {
    const f = el("form"),
      mail = field(f, "Электронная почта", "email", "", true),
      password = field(f, "Пароль", "password", "", true);
    mail.autocomplete = "username";
    password.autocomplete = "current-password";
    const go = el("button", "Войти", f);
    let resume;
    if (previousOwner) {
      resume = btn("Вернуться к сохранённым записям", () => {
        if (localStorage.getItem(remembered) !== previousOwner) return login();
        return enter(previousOwner, "Сохранённый профиль", false, true);
      });
      $("#logout").hidden = false;
    }
    go.className = "primary";
    f.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      if (resume) resume.disabled = true;
      const current = epoch;
      try {
        const { data, error } = await auth.signInWithPassword({
          email: mail.value.trim(),
          password: password.value,
        });
        if (current !== epoch) return;
        if (error || !data.session) throw Error();
        await enter(data.user.id, data.user.email);
      } catch {
        alert("Вход не выполнен. Проверьте сеть, почту и пароль.");
      } finally {
        password.value = "";
        go.disabled = false;
        if (resume) resume.disabled = false;
      }
    };
    btn("Восстановить пароль", async () => {
      if (!mail.reportValidity()) return;
      const { error } = await auth.resetPasswordForEmail(mail.value.trim(), {
        redirectTo: new URL("./", location.href).href,
      });
      alert(
        error
          ? "Не удалось запросить письмо."
          : "Если аккаунт существует, откройте письмо на этом устройстве в том же браузере.",
      );
    });
  } else
    note(
      "Облачный вход отключён до проверки Supabase. В локальном профиле данные остаются на этом устройстве.",
    );
  if (previousOwner) return;
  const panel = el("details");
  el("summary", "Локальный профиль без облака", panel);
  el(
    "p",
    "Для отдельного дневника введите свою локальную фразу. Новая фраза откроет пустой профиль. Восстановить забытую фразу нельзя. Хранилище браузера не зашифровано.",
    panel,
  );
  const form = el("form", undefined, panel),
    pass = field(form, "Локальная фраза, от 12 символов", "password", "", true);
  pass.minLength = 12;
  pass.autocomplete = "off";
  el("button", "Открыть локально", form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const enc = new TextEncoder();
    const salt = localStorage.getItem("iga-v2-salt") || id();
    localStorage.setItem("iga-v2-salt", salt);
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(pass.value),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    pass.value = "";
    const profile = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        iterations: 600000,
        salt: enc.encode(salt),
      },
      key,
      256,
    );
    await enter("device-" + hex(profile), "", true);
  };
  if (localStorage.getItem("iga-v1"))
    note(
      "На этом адресе осталась история 1.0. Она сохранена отдельно. Перенос из файлов доступен в разделе «Экспорт» после проверки обеих копий.",
    );
}
async function start() {
  if (!auth) return login();
  auth.onAuthStateChange((event, session) => {
    if (!db || local || recovering) return;
    if (session && session.user.id !== db.owner) {
      lock();
      login();
      return;
    }
    if (event === "SIGNED_OUT") {
      expired = true;
      status();
    }
    if (event === "TOKEN_REFRESHED") {
      expired = false;
      schedule(0);
    }
  });
  const code = new URL(location.href).searchParams.get("code");
  if (code) {
    recovering = true;
    const flowId = new URL(location.href).searchParams.get("sb_flow_id");
    history.replaceState(null, "", location.pathname);
    const { error } = await auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined,
    );
    if (error) {
      recovering = false;
      alert("Ссылка недействительна. Запросите новую в том же браузере.");
      return login();
    }
    localStorage.removeItem(remembered);
    main.replaceChildren();
    const f = el("form"),
      p = field(f, "Новый пароль", "password", "", true);
    p.autocomplete = "new-password";
    p.minLength = 12;
    el("button", "Сменить пароль", f);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const { error } = await auth.updateUser({ password: p.value });
      p.value = "";
      if (error) return alert("Не удалось сменить пароль.");
      recovering = false;
      $("#logout").click();
    };
    return;
  }
  let saved = localStorage.getItem(remembered);
  const storedUser = cachedSession()?.user?.id;
  if (saved && storedUser && storedUser !== saved) {
    localStorage.removeItem(remembered);
    saved = null;
  }
  if (saved) await enter(saved, "Сохранённый профиль", false, true);
  const current = epoch;
  const {
    data: { session },
  } = await auth.getSession();
  if (current !== epoch) return;
  if (session && session.user.id === saved) {
    email = session.user.email;
    expired = false;
    status();
    if (tab === "today" && !dirty && db) {
      if (new URLSearchParams(location.search).get("intake") === "queue")
        go("inbox");
      else render();
    }
    schedule(0);
  } else if (!saved || session) {
    lock();
    login();
  }
}
const shortActions = {add:"Добавить", edit:"Изменить", delete:"Удалить", save:"Сохранить"};
const compactLabels = new Map(Object.entries({
  "Приём лекарства":"Лекарство","Открыть доступ и показать QR-код":"Открыть доступ по QR",
  "Обновить данные и срок":"Обновить доступ",
  "К заявке в помощнике":"К заявке","Вернуться к сохранённым записям":"К записям",
  "Копировать Authorization":"Копировать заголовок","Создать или заменить ключ":"Создать / сменить ключ",
  "Текст проверен · отправить":"Проверил · отправить","Подтвердить запись":"Подтвердить",
  "Скрыть из активных":"Скрыть","Отправить на обработку":"Обработать",
  "Перейти к проверке текста для облака":"Проверить текст","Начать обработку":"Обработать",
  "Открыть расписание":"Расписание","Внести показатели":"Показатели",
  "Перенести на выбранное время":"Перенести","Текущая неделя":"Эта неделя",
  "Загрузить документ":"Загрузить","Открыть документы":"Документы",
  "Создать постоянную ссылку":"Постоянная ссылка","Копировать постоянную ссылку":"Копировать ссылку",
  "Поделиться постоянной ссылкой":"Поделиться ссылкой","Создать ссылку на 24 часа":"Ссылка на 24 ч",
  "Прикрепить документ":"Прикрепить","Выбрать записи и документы":"Выбрать источники",
  "Скопировать адрес входа":"Копировать адрес","Закрыть гостевой доступ":"Закрыть гостю",
  "Открыть гостевой доступ":"Открыть гостю","Выйти из гостевого режима":"Выйти из guest",
  "Отметить все прочитанными":"Прочитать все","Проверить два быстрых уведомления":"Тест уведомлений",
  "Убрать из расписания":"Убрать событие","К сегодняшней дате":"Сегодня",
  "Настроить по назначению врача":"Настроить приём","Открыть сводку пациента":"Сводка пациента",
  "Внести измерения":"Измерения","Загрузить фото или PDF":"Фото или PDF",
  "Загрузить PDF или фото":"PDF или фото","Выбрать из документов":"Из документов",
  "Источник результата":"Источник","Резервная копия JSON":"Копия JSON",
  "Копия профиля, ДМС и входящих":"Профиль, ДМС, входящие","Копия для возврата к 1.0":"Копия для v1.0",
  "Подтвердить объединение":"Объединить","Очистить локальный профиль":"Очистить локально",
  "Доступна новая версия · Обновить":"Обновить приложение","Показать новые данные":"Новые данные",
  "Синхронизировать":"Синхронизация","Открыть локально":"Локальный вход",
  "Снять отметку":"Снять","‹ К предыдущему графику":"К графику"
}));
const toolIcons = [
  [/^(Скачать|Копия|Резервная|Оригинал)|CSV для Excel/,"download"],
  [/^(Загрузить|Прикрепить)/,"upload"], [/^(Скопировать|Копировать)/,"copy"],
  [/^(Отозвать|Очистить|Убрать|Отключить|Закрыть доступ|Закрыть гостевой)/,"block"],
  [/^(Закрыть|Отменить|Пропуст)/,"close"], [/^(Выйти|Войти|Открыть локально)/,"door"],
  [/^(Снять|Вернуть|Назад|‹|К предыдущему)/,"back"],
  [/^(Проверить|Перейти к проверке|Посмотреть|Показать|Открыть сводку)/,"view"],
  [/^(Поделиться|Отправить|Текст проверен)/,"send"], [/пароль|ключ|доступ|guest/i,"lock"],
  [/^(Синхрон|Повторить|Обновить|Доступна новая|Заменить)/,"refresh"],
  [/^(Принял|Посетил|Сдано|Подтвердить|Отметить|Завершить|Выбрать)/,"check"],
  [/^(Перенести|Отложить|Начать|Время)/,"time"], [/QR-код/,"qr"],
  [/ссылк|Связать|связи/i,"link"], [/^(Внести|Событие|Приём лекарства|Создать|Заполнить)/,"plus"],
  [/расписан|недел|дату|сегодня|история|план/i,"calendar"],
  [/^(Настроить|Включить)/,"settings"], [/^(Источник|Бланк|Предыдущий бланк|Открыть документ|Журнал|Весь журнал)/,"file"],
  [/^(Открыть|К |Дальше|Разобрать|Подготовить)/,"next"]
];
function setActionColor(button) {
  if (button.dataset.fullAction) {
    for (const attr of ["title","aria-label"])
      if (button.getAttribute(attr) === button.dataset.fullAction) button.removeAttribute(attr);
    delete button.dataset.fullAction;
  }
  const label = button.textContent.trim().replace(/^[+＋]\s+(?=[А-ЯЁа-яё])/u, "");
  delete button.dataset.tool;
  if (label === "‹" || label === "›") return;
  const action = /^Добавить(?:\s|$)/i.test(label) ? "add"
    : /^Сохранить(?:\s|$)/i.test(label) ? "save"
    : /^(Изменить|Редактировать)(?:\s|$)/i.test(label) ? "edit"
    : /^Удалить(?:\s|$)/i.test(label) ? "delete"
    : /^Отмена(?:\s|$)/i.test(label) ? "cancel" : "";
  if (action) button.dataset.actionColor = action;
  else delete button.dataset.actionColor;
  if (button.childNodes.length !== 1 || button.firstChild.nodeType !== Node.TEXT_NODE) return;
  if (button.matches("nav button,.card-grid button,.section-picker button,.file-tabs button,.period-picker button,.directory-tabs button,.plan-filters button,.lab-filters button,.guide-filters button,[aria-pressed],.iq-week button,.chart-value-link")) return;
  const icon = !action && (toolIcons.find(([pattern])=>pattern.test(label))?.[1] ||
    (/^[А-ЯЁа-яёA-Za-z]/.test(label) ? "next" : ""));
  if (icon) button.dataset.tool = icon;
  const compact = shortActions[action] || compactLabels.get(label) || label.replace(/^‹\s+/,"");
  if (compact !== button.textContent || shortActions[action] || icon) {
    button.dataset.fullAction = label;
    if (!button.title) button.title = label;
    if (!button.hasAttribute("aria-label")) button.setAttribute("aria-label",label);
    button.firstChild.data = compact;
  }
}
const buttonLabels = new MutationObserver(changes => {
  for (const button of new Set(changes.map(change=>change.target))) setActionColor(button);
});
for (const button of document.querySelectorAll("header button")) {
  setActionColor(button);
  buttonLabels.observe(button,{childList:true});
}
function el(tag, text, parent = main) {
  let n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (tag === "button") {
    parent.append(n);
    setActionColor(n);
    buttonLabels.observe(n,{childList:true});
    return n;
  }
  parent.append(n);
  return n;
}
function btn(text, fn, parent = main) {
  let n = el("button", text, parent);
  if (
    doctor &&
    /^(Добавить|Изменить|Сохранить|Удалить|Загрузить|Настроить|Отключить|Принял|Пропустил|Снять отметку|Выбрать|Связать|Прикрепить|Сравнить варианты|Перенести|Сдано|Назначить дату)/.test(
      text,
    )
  ) {
    n.hidden = true;
    n.disabled = true;
    return n;
  }
  n.onclick = fn;
  const previous = n.previousElementSibling;
  if (n.dataset.actionColor === "delete" && previous?.dataset.actionColor === "edit")
    pairActions(previous,n);
  return n;
}
function pairActions(first,second) {
  const row = document.createElement("div");
  row.className = "action-pair";
  first.before(row);
  row.append(first,second);
}
function cancelForm(form,handler) {
  const submit = form.querySelector('button[data-action-color="save"][type="submit"]');
  const cancel = btn("Отмена",handler,form);
  cancel.type = "button";
  if (submit) pairActions(submit,cancel);
}
function field(parent, name, type = "text", value = "", required = false) {
  let l = el("label", name, parent),
    n = el(type === "textarea" ? "textarea" : "input", undefined, l);
  if (type !== "textarea") n.type = type;
  n.value = value;
  n.required = required;
  if (type === "number") n.step = "any";
  return n;
}
function note(t) {
  el("p", t).className = "note";
}
const tabs = {
  today: "Сегодня",
  med: "Расписание",
  journal: "Журнал",
  settings: "Настройки",
};
const screens = {
  chat:doctor?"Связь с пациентом":"Связь с врачом",
  reminders: "Уведомления",
  sharing: "Доступ для врача",
  inbox: "AI-помощник",
  ...tabs,
  directory: "ДМС и клиники",
  profile: "Профиль",
  guest: "Гостевой доступ",
  iqos:"IQOS",
  health: "Самочувствие",
  lab: "Обследования",
  stock: "Аптечка",
  photo: "Документы",
  export: "Экспорт",
  account: "Облако",
  orders: "Назначения",
  history: "История приёма",
  therapy: "План лечения",
};
const parents = {
  chat:"journal",
  reminders: "settings",
  sharing: "settings",
  inbox: "today",
  directory: "journal",
  profile: "settings",
  guest: "settings",
  iqos:"journal",
  health: "journal",
  lab: "journal",
  stock: "journal",
  photo: "journal",
  orders: "settings",
  account: "settings",
  export: "settings",
  history: "med",
  therapy: "med",
};
let labView="trends",scheduleView="all"
const savedScreens=new Map();
function go(screen,view,returning=false) {
  if (
    doctor &&
    [
      "inbox",
      "settings",
      "reminders",
      "sharing",
      "export",
      "orders",
      "account",
      "directory",
      "profile",
      "guest",
    ].includes(screen)
  )
    return;
  if(db && !doctor && tab!==screen && !dirty && main.querySelector(".screen-title"))
    savedScreens.set(tab,currentPullView(scrollY));
  const prior=returning && !doctor && !cardTarget && screen!==tab && savedScreens.get(screen);
  if(screen==="lab")labView=cardTarget?"plan":view||"trends"
  if(screen==="med")scheduleView=view||"all"
  iqSelected=screen==="iqos"&&typeof view==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(view)?view:null
  tab = screen;
  page = 0;
  if(prior && prior.owner===db?.owner){
    restoring=prior;
    page=prior.page;
    if(tab==="lab")labView=prior.labView;
    if(tab==="med")({day,scheduleView}=prior);
    if(tab==="today")({wellnessPeriod,wellnessDetails}=prior);
    if(tab==="today"||tab==="iqos")({iqMonday,iqSelected,iqPeriod}=prior);
    if(tab==="photo")({missingOnly,fileFilter,fileQuery,oldestFirst}=prior);
  }
  render();
  focusScreen();
}
function focusScreen() {
  const title = main.querySelector("h2");
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
const tileText = {
  chat:"Вопросы и ответы",
  health:"Замеры и симптомы",iqos:"Сеансы и время",lab:"Анализы и план",
  stock:"Запасы лекарств",history:"Отметки по дням",photo:"Бланки и фото",
  directory:"Полисы и врачи",profile:"Данные и пароль",reminders:"Напоминания",
  orders:"Дозы и курсы",sharing:"Ссылка и QR-код",guest:"Вход по паролю",
  account:"Синхронизация",export:"Копии и возврат",inbox:"Файлы и расходы"
};
function cards(items) {
  const grid = el("div");
  grid.className = "card-grid";
  for (const [screen, caption] of items) {
    const button = btn(screens[screen], () => go(screen,undefined,true), grid);
    button.setAttribute("aria-label", screens[screen]);
    button.className = "link-card";
    button.dataset.destination = screen;
    if(screen==="chat")el("span",chatCount?" · "+chatCount:"",button).dataset.mailCount="";
    button.title = caption;
    button.setAttribute("aria-description",caption);
    el("small", tileText[screen] || caption, button);
  }
}
function safeForAI(text) {
  return (
    text.length > 0 &&
    new TextEncoder().encode(text).length <= 30000 &&
    !/(?:\d[\s()\-]*){11}|@|https?:|www\.|иин|жсн|паспорт|адрес|фамилия|дата рождения/i.test(
      text,
    )
  );
}
function inboxPage() {
  const requestedDigest=cardTarget
  cardTarget=""
  if (doctor || local || expired || !auth || !db) return;
  const owner = db,
    root = el("section"),
    active = () =>
      db === owner && !expired && !doctor && !local && root.isConnected;
  root.className = "intake";
  // Keep originals accessible even while the main form is busy.
  const early = el("section");
  early.className = "intake";
  early.hidden = true;
  function showOriginals() {
    if (!active()) return;
    early.replaceChildren();
    const items = queue().reverse().filter(item => item.status !== "cancelled");
    early.hidden = !items.length;
    if (!items.length) return;
    el("h3", "Документы в обработке · " + items.length, early);
    el("p", "Подготовка продолжается. Оригиналы уже можно скачать.", early);
    for (const item of items) {
      const card = el("article", undefined, early);
      el("small", new Date(item.created).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" }), card);
      for (const [i,p] of item.parts.entries()) {
        const name = "IgA-" + item.ref + "-" + (i+1) + "." + labMime[p.mime];
        const button = btn("Скачать " + name, async () => {
          button.disabled = true;
          try {
            const bytes = await api.downloadLab(p.digest,p.mime);
            if (active()) download(name,bytes,p.mime);
          } catch {
            if (active()) el("p","Не удалось скачать файл. Повторите попытку.",card);
          } finally { button.disabled = false; }
        },card);
      }
    }
  }
  const api = cloud(owner.owner, auth, active);
  let state;
  let ai;
  let phone,
    phoneNotice = "";
  const drafts = new Map();
  const freshImages = new Set();
  async function receivePhone() {
    phone = await api.phone().catch(() => null);
    if (!phone) return;
    for (const f of phone.files) {
      check(active());
      if (!queue().some((q) => q.parts.some((p) => p.digest === f.digest))) {
        const mime = Object.keys(labMime).find((m) => labMime[m] === f.ext);
        check(mime && /^[a-f0-9]{64}$/.test(f.digest));
        const ref = crypto.randomUUID().slice(0, 12);
        const item = {
          kind: "intake-v1",
          cloud: true,
          phone: true,
          ref,
          parts: [{ digest: f.digest, mime }],
          created: f.created,
          updated: new Date().toISOString(),
          status: f.added > 0 ? "done" : "pending",
          serverChecked: Number.isInteger(f.added),
          comment: f.added > 0
            ? "С iPhone · добавлено результатов: " + f.added + ". Проверьте остальные строки в оригинале."
            : f.ocr_status === "ward_review" ? "Дежурный терапевт · сверьте данные пациента и рекомендации с фото. " + (f.ocr_draft || "")
            : f.ocr_status === "rheumatology_review" ? "Ревматолог · проверьте дату, назначения и дозы по оригиналу."
            : f.ocr_status === "nephrology_incomplete" ? "Нефролог · текст после заголовка рекомендаций не прочитан. Нужна полная страница с назначениями."
            : f.ocr_status === "nephrology_review" ? "Нефролог · проверьте дату осмотра, данные пациента и рекомендации на оригинале."
            : f.ocr_status === "consultation_review" ? "Консультация · проверьте реквизиты и строки назначений на фото."
            : f.added === 0 ? "С iPhone · новых однозначных значений нет. Проверьте документ." : "С iPhone",
        };
        await save([...state.info, item]);
        if (mime.startsWith("image/")) freshImages.add(f.digest);
      }
      await api.phone("ack", f.digest);
    }
  }
  async function phoneDrafts() {
    let started = false;
    for (const item of queue()
      .filter(
        (x) =>
          x.phone && !(x.serverChecked && (x.status === "done" ||
            (x.parts[0].mime !== "application/pdf" && !freshImages.has(x.parts[0].digest)))) &&
          (x.status === "pending" ||
            (x.status === "done" &&
              !x.clinic &&
              x.parts[0].mime === "application/pdf")),
      )
      .reverse()) {
      const p = item.parts[0];
      const existing = ai?.jobs?.[p.digest];
      if (
        (existing && (item.clinic || existing.status !== "ready")) ||
        drafts.has(p.digest)
      )
        continue;
      check(active());
      const bytes = await api.downloadLab(p.digest, p.mime);
      const { recognize } = await import("./src/recognition.js");
      let timer;
      const text = await Promise.race([
        recognize(new Blob([bytes], { type: p.mime }), true).catch(() => null),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 20000); }),
      ]).finally(() => clearTimeout(timer));
      if (!text) {
        phoneNotice = "Распознавание не завершено. Оригиналы доступны в заявках.";
        break;
      }
      check(active());
      drafts.set(p.digest, text);
      if (existing || item.status === "done") {
        if (text.source && text.source !== "Источник не определён") {
          await save(
            state.info.map((x) =>
              x.ref === item.ref ? { ...x, clinic: text.source } : x,
            ),
          );
        }
        continue;
      }
      if (await planVisit(item, appointment(text.text))) return;
      if (
        !item.serverChecked && text.automatic &&
        ai?.configured &&
        safeForAI(text.automatic) &&
        item.parts.length === 1
      ) {
        const updated = {
          ...item,
          clinic: text.source,
          sampleDay: text.day,
          autoFields: text.automatic,
          updated: new Date().toISOString(),
        };
        await save(state.info.map((x) => (x.ref === item.ref ? updated : x)));
        check(active());
        const res = await api.analyze({
          action: "start",
          d: p.digest,
          text: text.automatic,
        });
        started = true;
        if (res.status === "budget") break;
      }
    }
    if (started) await fetchAI();
  }
  function phonePanel() {
    const panel = el("details", undefined, root);
    el("summary", "Настроить отправку с iPhone", panel);
    const status = el(
      "p",
      phone
        ? phone.enabled
          ? "Ключ активен"
          : "Ключ не создан"
        : "Нет связи с приёмником. Обновите очередь.",
      panel,
    );
    if (!phone) return;
    el(
      "p",
      "В «Командах» создайте «Отправить в IgA». В сведениях включите «На странице экспорта» для PDF и изображений. Добавьте «Получить содержимое URL» и «Показать результат».",
      panel,
    );
    el(
      "p",
      "Метод POST · Тело запроса → Файл → Входные данные команды. Отправляйте по одному PDF, JPEG или PNG до 12 МБ. До 20 новых файлов за 24 часа.",
      panel,
    );
    const url = project + "/functions/v1/iga-drop";
    const address = field(panel, "URL", "text", url);
    address.readOnly = true;
    btn(
      "Копировать URL",
      () => navigator.clipboard.writeText(url).catch(() => address.select()),
      panel,
    );
    el(
      "p",
      "В «Заголовки» добавьте Authorization. Скопируйте значение целиком вместе с Bearer. Оно даёт право загрузки. Не публикуйте команду. Замена отключит старый ключ.",
      panel,
    );
    const out = el("div", undefined, panel);
    let locked = false;
    async function manage(enable) {
      if (
        locked ||
        !active() ||
        !confirm(
          enable
            ? "Создать ключ загрузки? Прежний перестанет работать."
            : "Отозвать ключ загрузки?",
        )
      )
        return;
      locked = true;
      out.replaceChildren();
      try {
        const token =
          "iga_" +
          Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
            x.toString(16).padStart(2, "0"),
          ).join("");
        phone = await api.phone(
          enable ? "rotate" : "revoke",
          enable ? await sha(token) : null,
        );
        check(active() && phone.enabled === enable);
        status.textContent = enable
          ? "Ключ создан. Скопируйте сейчас, повторно он не показывается."
          : "Ключ отозван";
        if (enable) {
          const secret = field(
            out,
            "Authorization",
            "password",
            "Bearer " + token,
          );
          secret.readOnly = true;
          secret.autocomplete = "off";
          btn(
            "Копировать Authorization",
            async () => {
              try {
                await navigator.clipboard.writeText(secret.value);
                status.textContent =
                  "Скопировано. Вставьте в заголовок команды.";
              } catch {
                secret.type = "text";
                secret.select();
              }
            },
            out,
          );
          btn("Скрыть ключ", () => out.replaceChildren(), out);
          setTimeout(() => {
            if (out.contains(secret)) out.replaceChildren();
          }, 300000);
        }
      } catch {
        status.textContent = "Изменение не подтверждено. Обновите очередь.";
      } finally {
        locked = false;
      }
    }
    btn("Создать или заменить ключ", () => manage(true), panel);
    btn("Отозвать ключ", () => manage(false), panel);
    el(
      "small",
      "Сервер проверяет PDF с текстом, фото ОАМ и поддерживаемые консультационные листы без отправки в OpenAI. Снимайте страницу целиком. Для импорта консультации нужны данные пациента, дата осмотра и врач. Назначения сохраняются в истории без изменения расписания. Сверьте результаты с оригиналом.",
      panel,
    );
  }
  const queue = () => state.info.filter((x) => x.kind === "intake-v1");
  async function planVisit(item, visit) {
    if (
      !visit ||
      visit.day < today() ||
      item.status !== "pending" ||
      item.parts.length !== 1
    )
      return false;
    const key =
      "lab:visit_" +
      (await sha(new TextEncoder().encode(visit.day + "|" + visit.title)));
    const current = await owner.all();
    check(active());
    if (
      !current.some(
        (x) =>
          x.key === key ||
          x.value?.appointmentRef === item.ref ||
          (x.value?.labPlan &&
            x.value.Срок === visit.day &&
            x.value.Анализы === visit.title),
      )
    ) {
      const value = {
        labPlan: true,
        Дата: today(),
        Срок: visit.day,
        Анализы: visit.title,
        Периодичность: "",
        "Последняя сдача": "",
        "Источник / примечание": "Талон · " + item.ref,
        appointmentRef: item.ref,
      };
      await owner.put([change(undefined, key, value)], current);
      schedule();
    }
    check(active());
    await save(
      state.info.map((x) =>
        x.ref === item.ref
          ? {
              ...x,
              status: "done",
              updated: new Date().toISOString(),
              result:
                "Талон учтён · " + visit.title + " · " + shortDate(visit.day),
            }
          : x,
      ),
    );
    await refresh(owner, true);
    return true;
  }
  async function fetchAI() {
    const ids = queue()
      .filter((x) => x.cloud && x.status !== "cancelled")
      .flatMap((x) => x.parts.map((p) => p.digest))
      .slice(-500);
    ai = await api.analyze({ action: "list", ids }).catch(() => null);
    check(active());
  }
  const labels = {
    pending: "В очереди",
    working: "В обработке",
    review: "Нужно уточнение",
    done: "Обработано",
    cancelled: "Отменено",
  };
  async function load() {
    const result = await unpackDirectory(await privateRPC(owner, "directory"));
    check(active());
    state = result;
    phoneNotice = "";
    showOriginals();
    try {
      await receivePhone();
    } catch {
      phoneNotice = "Не все файлы с iPhone получены. Обновите очередь.";
    }
    showOriginals();
    await fetchAI();
    try {
      await phoneDrafts();
    } catch {
      phoneNotice =
        "Не удалось подготовить все файлы с iPhone. Обновите очередь.";
    }
  }
  async function save(info) {
    const packed = await encodeDirectory(info);
    check(active() && packed[0].content.length < 520000);
    const result = await unpackDirectory(
      await privateRPC(owner, "directory", "save", {
        rev: state.rev,
        info: packed,
      }),
    );
    check(active() && same(result.info, info));
    state = result;
  }
  async function run(task) {
    if (!active() || root.inert) return;
    root.inert = true;
    const progress = el("p", "Проверяем данные…", root);
    try {
      const msg = await task();
      if (active() && msg !== false) draw(msg);
    } catch {
      if (active()) {
        const alert = el(
          "p",
          "Действие не подтверждено. Обновите очередь и проверьте подключение перед повтором.",
          root,
        );
        alert.role = "alert";
        btn("Обновить очередь", () => run(load), root);
      }
    } finally {
      progress.remove();
      root.inert = false;
    }
  }
  function update(item, status, fields = {}) {
    return run(async () => {
      check(state.info.includes(item));
      const next = {
        ...item,
        ...fields,
        status,
        updated: new Date().toISOString(),
      };
      await save(state.info.map((v) => (v === item ? next : v)));
      return labels[status] + " · " + item.ref;
    });
  }
  function renderCloud(item, card) {
    const results = item.parts.map((p) => ai?.jobs?.[p.digest]);
    for (const [i, p] of item.parts.entries()) {
      const job = results[i],
        result = job?.result;
      const section = el("section", undefined, card);
      el(
        "h4",
        "Файл " +
          (i + 1) +
          " · " +
          (result?.kind ||
            { working: "В обработке", failed: "Ошибка обработки" }[
              job?.status
            ] ||
            "Анализ не запущен"),
        section,
      );
      if (!job && ai?.configured && item.status === "pending") {
        const hint = el(
          "small",
          ai.spent > 4940000
            ? "Остаток бюджета меньше резерва."
            : "Можно подготовить текст повторно.",
          section,
        );
        const draft = drafts.get(p.digest);
        if (draft)
          el(
            "strong",
            [draft.source, draft.kind].filter(Boolean).join(" · "),
            section,
          );
        const prepare = async () => {
          hint.textContent = "Читаем файл…";
          try {
            const buf = draft ? null : await api.downloadLab(p.digest, p.mime);
            const text = draft
              ? draft.text
              : await (
                  await import("./src/recognition.js")
                )
                  .recognize(new Blob([buf], { type: p.mime }))
                  .catch(() => "");
            check(active());
            const input = field(
              section,
              "Удалите личные данные перед отправкой в OpenAI",
              "textarea",
              text,
            );
            btn(
              "Текст проверен · отправить",
              () =>
                run(async () => {
                  check(
                    safeForAI(input.value.trim()) &&
                      cleanText(input.value).trim() === input.value.trim(),
                  );
                  const res = await api.analyze({
                    action: "start",
                    d: p.digest,
                    text: input.value.trim(),
                  });
                  await load();
                  return res.status === "budget"
                    ? "Месячный бюджет исчерпан"
                    : "Проверьте результат в очереди";
                }),
              section,
            );
            hint.textContent = "";
          } catch {
            hint.textContent = "Не удалось открыть оригинал.";
          }
        };
        if (draft) prepare();
        else btn("Подготовить текст", prepare, section);
      }
      if (job?.status === "failed")
        el(
          "p",
          "Проверьте ключ, баланс и состояние сервиса. Повторного списания автоматически не будет.",
          section,
        );
      if (!result) continue;
      const r = result;
      el("strong", r.title, section);
      el(
        "p",
        [r.date, r.summary, r.question].filter(Boolean).join(" · "),
        section,
      );
      if (
        !["Анализы", "Консультация", "Обследование", "Направление"].includes(
          r.kind,
        )
      ) {
        el(
          "small",
          r.kind === "Лекарство"
            ? "Сверьте препарат в аптечке. Назначения и приёмы не менялись."
            : "Результат оставлен в личной очереди.",
          section,
        );
        continue;
      }
      const prefix = "lab:ai_" + p.digest + "_";
      if (rows.some((x) => x.key === prefix + "0")) {
        el("p", "Запись уже внесена или удалена. Повтор пропущен.", section);
        continue;
      }
      if (item.status !== "pending") continue;
      const details = el("details", undefined, section);
      el(
        "summary",
        "Проверить и внести в обследования · показателей " + r.points.length,
        details,
      );
      el(
        "small",
        "Сверьте с оригиналом. Текст записи и выбранные показатели будут видны допущенным читателям. Файл остаётся закрытым.",
        details,
      );
      const date = field(
        details,
        "Дата документа или забора",
        "date",
        item.sampleDay || r.date,
      );
      const title = field(
        details,
        "Название / врач",
        "text",
        [r.title, item.clinic].filter(Boolean).join(" · "),
      );
      const summary = field(
        details,
        "Сведения из документа",
        "textarea",
        r.summary,
      );
      const points = r.points.map((pt) => {
        const box = el("details", undefined, details);
        el("summary", pt.name + " · " + pt.value + " " + pt.unit, box);
        const use = field(box, "Включить в график", "checkbox");
        const name = field(box, "Показатель", "text", pt.name);
        const value = field(box, "Значение", "text", pt.value);
        const unit = field(box, "Единица", "text", pt.unit);
        const group = field(box, "Группа", "text", pt.group);
        const reference = field(
          box,
          "Референс из бланка",
          "text",
          pt.reference,
        );
        return { use, name, value, unit, group, reference };
      });
      const info = el("p", "", details);
      btn(
        "Подтвердить запись",
        async () => {
          const source = "AI-помощник · " + item.ref + " · файл " + (i + 1);
          const values = [
            {
              Дата: date.value,
              "Обследование / врач": title.value.trim(),
              "Результат / статус": summary.value.trim(),
              "Источник / рекомендации": source,
            },
          ];
          try {
            check(
              active() &&
                date.value &&
                title.value.trim() &&
                summary.value.trim(),
            );
            for (const t of points.filter((t) => t.use.checked)) {
              const v = t.value.value.trim().replace(",", ".");
              check(/^-?\d+(\.\d+)?$/.test(v) && t.unit.value.trim());
              values.push({
                labMeasure: true,
                Дата: date.value,
                Показатель: t.name.value.trim(),
                Значение: String(Number(v)),
                Единица: t.unit.value.trim(),
                Группа: t.group.value.trim(),
                "Верхняя граница": "",
                "Норма от": "",
                "Норма до": "",
                "Источник / примечание":
                  source + " · " + t.reference.value.trim(),
              });
            }
            for (const [j, v] of values.entries()) {
              v.phoneDigest=p.digest; v.phoneExt=labMime[p.mime];
              validate(prefix + j, v);
              if (
                [...data.lab, ...values.slice(0, j)].some(
                  (x) =>
                    x.Дата === v.Дата &&
                    (v.labMeasure
                      ? x.labMeasure &&
                        labSeriesKey(x) === labSeriesKey(v) &&
                        Number(x.Значение) === Number(v.Значение)
                      : x["Обследование / врач"] === v["Обследование / врач"]),
                )
              ) {
                info.textContent =
                  "Возможный дубль. Проверьте дату и выбранные показатели.";
                return;
              }
            }
            if (
              !confirm(
                "Внести в обследования после сверки с оригиналом? Показателей: " +
                  (values.length - 1),
              )
            )
              return;
            await commit(() => {
              check(active() && !rows.some((x) => x.key.startsWith(prefix)));
              values.forEach((v, j) => {
                keys.set(v, prefix + j);
                data.lab.push(v);
              });
            });
          } catch {
            info.textContent = "Проверьте дату, название, значения и единицы.";
          }
        },
        details,
      );
    }
    if (item.status === "pending") {
      if (results.every((r) => r?.status === "ready"))
        btn("Завершить проверку", () => update(item, "done"), card);
      else btn("Скрыть из активных", () => update(item, "cancelled"), card);
    }
  }
  function draw(message) {
    early.hidden = true;
    early.replaceChildren();
    root.replaceChildren();
    const panel = el("section", undefined, root);
    el("h3", "Обработка документов", panel);
    el(
      "p",
      ai?.configured
        ? "Готов к обработке · GPT-5.4 mini"
        : "Обработка недоступна. Можно сохранить файл в личной очереди.",
      panel,
    );
    if (ai) {
      const usage=el("details",undefined,panel)
      el("summary","Расходы за месяц",usage)
      el(
        "small",
        "С учётом резерва $" +
          (ai.spent / 1e6).toFixed(4) +
          " из $5 · заявок " +
          ai.count +
          " · токены " +
          ai.input +
          " входящих / " +
          ai.output +
          " исходящих",
        usage,
      );
      const meter = el("progress", undefined, usage);
      meter.max = 5000000;
      meter.value = ai.spent;
      meter.style.width = "100%";
    }
    phonePanel();
    if (phoneNotice) el("p", phoneNotice, root);
    const box = el("section", undefined, root);
    box.className = "intake-upload";
    root.prepend(box)
    el("h3", "Новый документ", box);
    el(
      "p",
      "Выберите один документ или несколько его страниц. PDF, JPEG и PNG до 12 МБ каждый.",
      box,
    );
    const camera = field(box, "Сделать фото", "file");
    camera.accept = "image/jpeg,image/png";
    camera.setAttribute("capture", "environment");
    const files = field(box, "Фото или файлы", "file");
    files.multiple = true;
    files.accept = "image/jpeg,image/png,application/pdf";
    const note = field(box, "Комментарий по желанию", "text");
    note.maxLength = 300;
    el(
      "small",
      "Оригиналы остаются в личном хранилище. Для файлов из команды iPhone распознанные по шаблону показатели передаются в OpenAI автоматически. В остальных случаях проверьте текст. Сохранённые медицинские записи видны допущенным читателям.",
      box,
    );
    const status = el("p", message || "", box);
    status.setAttribute("role", "status");
    const previews = el("div", undefined, box);
    let fields = [],
      generation = 0;
    async function previewFiles() {
      submit.textContent = "Отправить на обработку";
      const seq = ++generation;
      previews.replaceChildren();
      fields = [];
      if (!ai?.configured) return;
      const selected = [...camera.files, ...files.files];
      if (
        !selected.length ||
        selected.length > 10 ||
        selected.some(
          (f) => f.size > labDocumentLimit || !Object.hasOwn(labMime, f.type),
        )
      )
        return;
      el(
        "p",
        "Личные данные фильтруются на устройстве. Сверьте текст до отправки. Для талона с датой достаточно нажать «Добавить в план» без передачи текста в OpenAI.",
        previews,
      );
      for (const [i, file] of selected.entries()) {
        status.textContent =
          "Распознавание на устройстве · " + (i + 1) + " из " + selected.length;
        let text = "";
        try {
          text = await (await import("./src/recognition.js")).recognize(file);
        } catch {}
        if (seq !== generation || !active()) return;
        const input = field(
          previews,
          "Текст для анализа · " + (i + 1),
          "textarea",
          text,
        );
        input.rows = 9;
        if (!text)
          input.placeholder =
            "Не удалось прочитать. Вставьте обезличенный текст.";
        fields.push(input);
      }
      if (fields.length === 1) {
        const visit = appointment(fields[0].value);
        if (visit && visit.day >= today()) {
          el(
            "strong",
            visit.title +
              " · " +
              shortDate(visit.day) +
              " · напоминание на главной",
            previews,
          );
          submit.textContent = "Добавить в план";
          fields[0].readOnly = true;
          status.textContent = "Талон распознан на устройстве";
          return;
        }
      }
      const consent = field(
        previews,
        "Проверил текст и удалил личные данные",
        "checkbox",
      );
      for (const input of fields)
        input.oninput = () => (consent.checked = false);
      status.textContent = "Ожидается проверка текста";
    }
    camera.onchange = files.onchange = previewFiles;
    const submit = btn(
      "Отправить на обработку",
      () => {
        const picked = [...camera.files, ...files.files];
        if (!picked.length || picked.length > 10) {
          status.textContent = "Выберите от 1 до 10 файлов.";
          return;
        }
        if (
          picked.some(
            (f) =>
              !Object.hasOwn(labMime, f.type) ||
              !f.size ||
              f.size > labDocumentLimit,
          )
        ) {
          status.textContent =
            "Нужны PDF, JPEG или PNG до 12 МБ. Для HEIC выберите экспорт в JPEG.";
          return;
        }
        const useAI = !!ai?.configured;
        const texts = fields.map((x) => x.value.trim());
        const visit =
          picked.length === 1 && texts.length === 1 && appointment(texts[0]);
        if (
          useAI &&
          !(visit && visit.day >= today()) &&
          (!previews.querySelector("input:checked") ||
            texts.length !== picked.length ||
            texts.some((x) => !safeForAI(x) || cleanText(x).trim() !== x))
        ) {
          status.textContent =
            "Проверьте текст каждого файла, удалите идентификаторы и подтвердите проверку. До 30 000 байт на файл.";
          return;
        }
        run(async () => {
          const parts = [];
          await load();
          for (const f of picked) {
            status.textContent =
              "Проверка файла " + (parts.length + 1) + " из " + picked.length;
            const buf = checkLabDocument(
              new Uint8Array(await f.arrayBuffer()),
              f.type,
            );
            const digest = await sha(buf);
            if (
              parts.some((p) => p.digest === digest) ||
              queue().some(
                (q) =>
                  q.status !== "cancelled" &&
                  q.parts.some((p) => p.digest === digest),
              )
            ) {
              status.textContent =
                "Один из файлов уже добавлен. Уберите повтор и отправьте оставшиеся страницы.";
              return false;
            }
            parts.push({ digest, mime: f.type });
          }
          for (const [i, p] of parts.entries()) {
            status.textContent = "Загрузка " + (i + 1) + " из " + parts.length;
            await api.uploadInbox(
              new Uint8Array(await picked[i].arrayBuffer()),
              p.mime,
              p.digest,
            );
          }
          const ref = crypto.randomUUID().slice(0, 12),
            created = new Date().toISOString();
          const job = {
            ...(useAI || ai ? { cloud: true } : {}),
            kind: "intake-v1",
            ref,
            parts,
            created,
            updated: created,
            status: "pending",
            comment: note.value.trim(),
          };
          check(!queue().some((q) => q.ref === ref));
          await save([...state.info, job]);
          if (visit && (await planVisit(job, visit))) return;
          if (useAI) {
            for (const [i, p] of parts.entries()) {
              check(active());
              await api
                .analyze({ action: "start", d: p.digest, text: texts[i] })
                .catch(() => null);
            }
            await fetchAI();
            return (
              "Заявка сохранена · " +
              ref +
              ". Обновите очередь для проверки результата."
            );
          }
          return "В очереди · " + ref;
        });
      },
      box,
    );
    submit.className = "primary";
    const jobs = queue()
      .reverse()
      .sort(
        (a, b) =>
          Number(["done", "cancelled"].includes(a.status)) -
          Number(["done", "cancelled"].includes(b.status)),
      );
    el("h3", "История обработки · " + jobs.length, root);
    btn("Обновить очередь", () => run(load), root);
    if (!jobs.length) el("p", "Очередь пуста", root);
    const worker = location.hostname === "127.0.0.1";
    for (const item of jobs) {
      const card = el("article", undefined, root);
      const label =
        item.serverChecked && item.status === "pending" ? "На проверку" :
        item.cloud && item.status === "pending"
          ? item.parts.every((p) => ai?.jobs?.[p.digest]?.status === "ready")
            ? "Готово к проверке"
            : "Облачная заявка"
          : labels[item.status];
      el("strong", label + " · " + item.ref, card);
      if(requestedDigest&&item.parts.some(p=>p.digest===requestedDigest)){
        card.style.outline="2px solid #9076ed"
        requestAnimationFrame(()=>card.scrollIntoView({block:"center"}))
      }
      if (item.clinic && !item.autoFields) el("p", item.clinic, card);
      if (item.autoFields) {
        el(
          "p",
          [item.clinic, item.sampleDay && shortDate(item.sampleDay)]
            .filter(Boolean)
            .join(" · "),
          card,
        );
        el(
          "small",
          "Поля для автоматического анализа · " + item.autoFields,
          card,
        );
        el(
          "small",
          "Сверьте дату и полноту результата с оригиналом перед записью.",
          card,
        );
      }
      el(
        "small",
        new Date(item.created).toLocaleString("ru-RU", {
          timeZone: "Asia/Almaty",
        }) +
          " · файлов " +
          item.parts.length,
        card,
      );
      for (const t of [
        item.comment && "Комментарий · " + item.comment,
        item.result && "Codex · " + item.result,
        item.reply && "Ответ владельца · " + item.reply,
      ])
        if (t) el("p", t, card);
      for (const [i, p] of item.parts.entries()) {
        const name = "IgA-" + item.ref + "-" + (i + 1) + "." + labMime[p.mime];
        btn(
          "Скачать " + name,
          () =>
            run(async () => {
              const bytes = await api.downloadLab(p.digest, p.mime);
              check(active());
              download(name, bytes, p.mime);
              return false;
            }),
          card,
        );
      }
      if (!item.cloud && item.status === "pending" && ai?.configured) {
        btn(
          "Перейти к проверке текста для облака",
          () => update(item, "pending", { cloud: true }),
          card,
        );
      }
      if (
        item.cloud &&
        item.status !== "cancelled" &&
        !item.result?.startsWith("Талон учтён")
      ) {
        renderCloud(item, card);
      } else if (item.status === "pending") {
        if (worker)
          btn("Начать обработку", () => update(item, "working"), card);
        btn("Отменить заявку", () => update(item, "cancelled"), card);
      }
      if (worker && item.status === "working") {
        const result = field(card, "Отчёт или вопрос", "textarea");
        result.maxLength = 1000;
        for (const [title, next] of [
          ["Завершить обработку", "done"],
          ["Запросить уточнение", "review"],
        ])
          btn(
            title,
            () => {
              if (!result.value.trim()) {
                result.focus();
                return;
              }
              update(item, next, { result: result.value.trim(), reply: "" });
            },
            card,
          );
        btn("Вернуть в очередь", () => update(item, "pending"), card);
      }
      if (!worker && item.status === "working")
        el("p", "Заявку обрабатывает Codex на компьютере.", card);
      if (item.status === "review") {
        const reply = field(card, "Ответ для Codex", "textarea");
        reply.maxLength = 500;
        btn(
          "Отправить ответ",
          () => {
            if (!reply.value.trim()) {
              reply.focus();
              return;
            }
            update(item, "pending", { reply: reply.value.trim() });
          },
          card,
        ).className = "primary";
        btn("Отменить заявку", () => update(item, "cancelled"), card);
      }
    }
  }
  run(load);
}
function sectionPicker(title,items,current,choose){
  const bar=el("div")
  bar.className="section-picker"
  bar.setAttribute("role","group")
  bar.setAttribute("aria-label",title)
  for(const [key,label] of items){
    const b=btn(label,()=>choose(key),bar)
    b.setAttribute("aria-pressed",String(current===key))
  }
}
function agendaFor(date){
  const events=[]
  for(const m of dailyMeds(date)){
    if(!data.logs[date+"|"+m.id]?.status)events.push({date,time:doseTime(m,date),m})
  }
  for(const item of dailyRoutine(date)){
    const missing=item.metrics?routineMissing(item,date):[]
    if(!item.metrics||missing.length)events.push({date,time:item.time,item,missing})
  }
  return events.sort((a,b)=>a.time.localeCompare(b.time))
}
function nextAgenda(date,now){
  const list=agendaFor(date)
  const earlier=list.filter(e=>e.time<now&&(e.m||e.item.metrics)).reverse()
  let upcoming=list.filter(e=>e.time>=now)
  if(!upcoming.length){
    const tomorrow=scheduleOffset(date,1)
    const starts=new Set([tomorrow])
    for(const r of availableLabRows("dailyRoutine"))if(r.Дата>date)starts.add(r.Дата)
    for(const m of data.meds){
      if(m.startDate>date)starts.add(m.startDate)
      for(const rule of (m.timeRules||"").split(","))if(rule.slice(0,10)>date)starts.add(rule.slice(0,10))
    }
    for(const start of [...starts].sort()){
      for(let i=0;i<7&&!upcoming.length;i++)upcoming=agendaFor(scheduleOffset(start,i))
      if(upcoming.length)break
    }
  }
  return {earlier,next:upcoming.filter(e=>e.time===upcoming[0].time)}
}
let updateAgenda=null
function tickAgenda(){
  if(!document.hidden&&!busy&&!dirty&&tab==="today"&&db&&updateAgenda)updateAgenda()
}
setInterval(tickAgenda,10000)
document.addEventListener("visibilitychange",tickAgenda)
function snoozeClock(time,now,delta){
  const base=time>now?time:now
  const total=Number(base.slice(0,2))*60+Number(base.slice(3))+delta
  return total>=1440?"":String(Math.floor(total/60)).padStart(2,"0")+":"+String(total%60).padStart(2,"0")
}
function quickReminder(kind,date,time,demo=false){
  const events=demo?[{date,time,demo,m:kind==="med"?{name:"Тестовый препарат"}:null,item:{title:"Тестовый мониторинг",metrics:true},missing:["АД","Пульс"]}]:agendaFor(date).filter(e=>e.time===time&&(e.m?"med":e.item.metrics?"monitor":"routine")===kind)
  if(!events.length&&kind==="monitor"&&!availableLabRows("dailyRoutine").some(x=>x.Дата<=date))return false
  const dialog=labDialog(demo?"Тест · Без сохранения":(kind==="med"?"Приём лекарств":kind==="monitor"?"Мониторинг":"Событие")+" · "+time)
  dialog.classList.add("quick-reminder")
  if(!events.length){
    el("p","Нет ожидающих событий на это время. Возможно, событие уже отмечено или перенесено.",dialog)
    btn("Открыть расписание",()=>{dialog.close();day=date;go("med")},dialog)
    return true
  }
  const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Almaty",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
  for(const event of events){
    const {m,item,missing}=event
    const row=el("section",undefined,dialog)
    el("strong",m?m.name:item.title,row)
    if(m||missing.length)el("small",m?[m.dose,m.doseDetail].filter(Boolean).join(" · "):missing.join(", "),row)
    function act(status){
      if(demo){
        if(m){dialog.close();note("Тест завершён. Отметка не сохранена.");return}
        const form=labDialog("Тест · Без сохранения")
        dialog.close()
        for(const label of ["Верхнее АД","Нижнее АД","Пульс"])field(form,label,"number","",false).addEventListener("input",e=>e.stopPropagation())
        btn("Завершить тест",()=>form.close(),form)
        return
      }
      if(!dialog.isConnected||!dialog.open||doctor||busy||dirty)return
      if(today()!==date||!agendaFor(date).some(e=>e.time===time&&(m?m===e.m:item===e.item))){
        dialog.close();note("Событие изменилось. Проверьте расписание.");return
      }
      if(m)recordDose(m,date,status)
      else {dialog.close();openMeasurements(date,item,time,true)}
    }
    if(m){
      btn("Принял",()=>act("Принял"),row).className="primary"
      btn("Пропустить",()=>act("Пропустил"),row)
    }else if(item.metrics)btn("Внести показатели",()=>act(),row).className="primary"
    delayControls(event,clock,dialog,row)
  }
  if(!demo)el("small","Перенос действует только сегодня после синхронизации.",dialog)
  return true
}
function snoozeEvent({date,time,m,item},clock){
  if(doctor||busy||dirty||today()!==date)return
  const dialog=labDialog("Отложить на сегодня")
  dialog.classList.add("snooze")
  const name=m?m.name:item.title
  el("strong",time+" · "+name,dialog)
  delayControls({date,time,m,item},clock,dialog,dialog)
  el("small","После синхронизации напоминание перенесётся только на сегодня. Остальные дни не изменятся.",dialog)
}
function delayControls({date,time,m,item,demo},clock,dialog,parent){
  const now=clock.format(new Date())
  el("p",time>now?"Прибавить к времени события":"Отложить от текущего времени",parent)
  const options=el("div",undefined,parent)
  options.className="delay-options"
  const custom=parent===dialog?parent:el("details",undefined,parent)
  if(custom!==parent)el("summary","Другое время",custom)
  const input=field(custom,"Другое время сегодня · Алматы","time","",true)
  input.addEventListener("input",event=>event.stopPropagation())
  input.min=snoozeClock(time,now,1)||"23:59"
  const error=el("p","",parent)
  error.setAttribute("role","alert")
  function apply(t){
    if(demo){dialog.close();note("Тест завершён. Расписание не изменено.");return}
    if(!dialog.open||!dialog.isConnected||doctor||busy||dirty)return
    if(today()!==date||!agendaFor(date).some(e=>e.time===time&&(m?m===e.m:item===e.item))){
      error.textContent="Событие изменилось. Откройте его заново.";return
    }
    if(!t||t<=time||t<=clock.format(new Date())){
      error.textContent="Выберите более позднее время до конца сегодняшнего дня.";return
    }
    if(m?dailyMeds(date).some(other=>other!==m&&other.name===m.name&&doseTime(other,date)===t):dailyRoutine(date).some(other=>other!==item&&other.time===t)){
      error.textContent=m?"На это время уже назначен приём этого лекарства.":"На это время уже назначено событие. Выберите другое время.";return
    }
    dialog.close()
    commit(()=>{
      if(m)return changeDoseTime(m,date,t,true,scheduleOffset(date,1))
      const series=item.seriesId||item.slotId||item.time
      splitRoutineDay(item,date,series)
      // A new record gets its own push receipt even if the old alert already fired.
      data.lab.push({...retimeException(item,t),Дата:date,lastDay:date,slotId:series,
        baseTime:item.baseTime||item.time,exception:true})
    })
  }
  for(const delta of [15,30,60]){
    const t=snoozeClock(time,now,delta)
    const b=btn("+"+delta+" мин",()=>apply(t),options)
    el("small",t||"Завтра",b)
    b.disabled=!t
  }
  const save=btn("Перенести на выбранное время",()=>apply(input.value),custom)
  save.className="primary"
  if(!snoozeClock(time,now,1)){
    save.disabled=input.disabled=true
    error.textContent="Сегодня уже нет более позднего времени."
  }

}
function agendaCard(date){
  const card=el("section")
  card.className="next-event"
  const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Almaty",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
  let minute="",activeSlot=""
  function showEvent(e,parent,late=false){
    const row=el("div",undefined,parent)
    row.className="event-line"
    const text=el("div",undefined,row)
    const {item,m,time}=e
    el("strong",(late?time+" · ":"")+(m?m.name:item.title),text)
    if(m||e.missing.length)el("small",m?[m.dose,m.doseDetail].filter(Boolean).join(" · "):e.missing.join(", "),text)
    if(doctor||e.date!==date)return
    const valid=()=>card.isConnected&&today()===date&&tab==="today"&&!busy&&!dirty
    if(m)btn("Отметить приём",()=>{
      if(!valid()||data.logs[date+"|"+m.id]?.status)return
      if(confirm("Вы уже приняли "+m.name+" · "+m.dose+"? Время по расписанию — "+time+"." )&&valid())recordDose(m,date,"Принял")
    },row)
    else if(item.metrics)btn("Внести показатели",()=>{
      if(valid())openMeasurements(date,item,time,true)
    },row)
    btn("Отложить",()=>{if(valid())snoozeEvent(e,clock)},row).className="delay-link"
  }
  updateAgenda=()=>{
    if(!card.isConnected)return
    if(today()!==date){if(!doctor)render();return}
    const now=clock.format(new Date())
    if(now===minute)return
    minute=now
    const expanded=card.querySelector("details")?.open
    const {earlier,next}=nextAgenda(date,now)
    const slot=next.length?next[0].date+"@"+next[0].time:"none"
    if(slot!==activeSlot){
      card.replaceChildren()
      card.hidden=!next.length&&!earlier.length
    }
    if(next.length){
      const first=next[0]
      const days=(Date.parse(first.date)-Date.parse(date))/86400000
      const mins=t=>Number(t.slice(0,2))*60+Number(t.slice(3))
      const left=days*1440+mins(first.time)-mins(now)
      const wait=[Math.floor(left/1440)+" дн.",Math.floor(left%1440/60)+" ч",left%60+" мин"].filter(s=>!s.startsWith("0 ")).join(" ")
      if(slot===activeSlot){card.querySelector(".event-head span").textContent=left?"Через "+wait:"Сейчас";return}
      const head=el("div",undefined,card)
      head.className="event-head"
      el("strong",(days===0?"Ближайшее событие":days===1?"Завтра":shortDate(first.date))+" · "+first.time,head)
      el("span",left?"Через "+wait:"Сейчас",head)
      for(const event of next)showEvent(event,card)
    }
    if(slot===activeSlot)return
    activeSlot=slot
    if(earlier.length){
      const past=el("details",undefined,card)
      el("summary","Ранее сегодня без отметки · "+earlier.length,past)
      past.open=!!expanded||!next.length
      for(const event of earlier)showEvent(event,past,true)
    }
  }
  updateAgenda()
}
const iqAttempted=new Set()
let iqMonday=null,iqSelected=null,iqPeriod="week"
const iqMidnight=d=>Date.parse(d+"T00:00:00+05:00")
const iqDate=t=>new Date(t+18000000).toISOString().slice(0,10)
const iqTime=t=>new Date(t+18000000).toISOString().slice(11,19)
function iqDuration(ms){
  const n=Math.floor(Math.max(0,ms)/1000)
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,"0")).join(":")
}
function iqRows(){
  return availableLabRows("iqos").filter(r=>Number.isSafeInteger(r.start)&&r.start>0&&r.start<8640000000000000&&(r.end==null||Number.isSafeInteger(r.end)&&r.end>=r.start&&r.end<8640000000000000)).sort((a,b)=>b.start-a.start)
}
function iqAdd(start,end){
  const row={iqos:true,Дата:iqDate(start),Время:iqTime(start),start,...(end==null?{}:{end})}
  data.lab.push(row)
  const key="lab:iqos_"+start
  if(!rows.some(r=>r.key===key))keys.set(row,key)
}
function iqStats(list,from,to,now){
  let count=0,ms=0
  for(const r of list){
    if(r.summary){
      if(r.start>=from&&r.start<to){count+=r.count;ms+=r.ms}
      continue
    }
    if(r.start>=from&&r.start<to)count++
    ms+=Math.max(0,Math.min(to,r.end??now)-Math.max(from,r.start))
  }
  return {count,ms}
}
function iqManual(entry=null){
  const dialog=labDialog(entry?"Изменить сеанс":"Добавить пропущенный сеанс")
  const form=el("form",undefined,dialog)
  const date=field(form,"Дата сеанса","date",entry?.Дата||iqSelected||today(),true)
  date.max=today()
  const time=field(form,"Начало · Алматы","time","",true)
  time.step=1
  if(entry)time.value=iqTime(entry.start)
  const minutes=field(form,"Минуты","number","",true)
  const seconds=field(form,"Секунды","number","0",true)
  for(const f of [minutes,seconds]){f.step=1;f.min=0}
  seconds.max=59
  if(entry){
    const duration=Math.round((entry.end-entry.start)/1000)
    minutes.value=Math.floor(duration/60)
    seconds.value=duration%60
  }
  const approx=field(form,"Примерная длительность","checkbox")
  approx.checked=!!entry?.estimated
  const error=el("p","",form)
  error.setAttribute("role","alert")
  const save=el("button","Сохранить сеанс",form)
  save.type="submit";save.className="primary"
  dialog.addEventListener("close",()=>{dirty=false},{once:true})
  form.onsubmit=e=>{
    e.preventDefault()
    if(doctor||busy||!dialog.open)return
    const start=Date.parse(date.value+"T"+time.value+"+05:00")
    const end=start+1000*(60*Number(minutes.value)+Number(seconds.value))
    if(!Number.isFinite(end)||end<=start||end>Date.now())return error.textContent="Укажите ненулевую длительность. Сеанс должен уже закончиться."
    if(iqRows().some(r=>r!==entry&&!r.summary&&(start===r.start||start<(r.end??Infinity)&&end>r.start)))return error.textContent="Это время уже занято другим сеансом."
    dialog.close();dirty=false
    if(iqSelected)iqSelected=date.value
    commit(()=>{
      if(entry)Object.assign(entry,{Дата:iqDate(start),Время:iqTime(start),start,end,estimated:approx.checked})
      else {iqAdd(start,end);data.lab.at(-1).estimated=approx.checked}
    })
  }
}
function iqComparison(list,dates,date,now){
  const start=iqMidnight(dates[0])
  const length=dates.filter(d=>d<=date).length
  const week=7*86400000
  const end=start+length*86400000
  const count=iqStats(list,start,end,now).count
  const previous=iqStats(list,start-week,end-week,now).count
  const avg=n=>(n/length).toFixed(1).replace(".",",")
  const range=length===7?"за неделю":"с начала недели по сегодня"
  const mean="Стиков в день · "+avg(count)+" в среднем "+range
  const label=length===7?"Прошлая неделя":"Те же дни прошлой недели"
  const diff=count-previous
  const comparison=!previous?label+" · нет записей для сравнения":
    label+" · "+avg(previous)+" в день. "+(!diff?"Без изменений":(diff>0?"Больше":"Меньше")+" на "+avg(Math.abs(diff))+" в день")
  return {mean,comparison}
}
function iqLimit(){
  const value=data.lab.find(r=>keys.get(r)==="lab:iqLimit")?.limit
  return Number.isInteger(value)&&value>=1&&value<=99?value:8
}
function iqSettings(){
  const section=el("details")
  el("summary","IQOS · Дневной лимит",section)
  const row=data.lab.find(r=>keys.get(r)==="lab:iqLimit")
  const input=field(section,"Стиков в день","number",String(iqLimit()),true)
  input.min=1;input.max=99;input.step=1
  const enabled=field(section,"Уведомлять при достижении лимита","checkbox")
  enabled.checked=row?.notify!==false
  el("small",local?"Для уведомлений нужен облачный профиль.":"Один раз в день после синхронизации на устройствах с включёнными уведомлениями. День считается по Алматы.",section)
  btn("Сохранить лимит",()=>{
    if(!input.reportValidity()||busy||doctor)return
    const value={iqConfig:true,Дата:today(),limit:Number(input.value),notify:enabled.checked}
    commit(()=>{
      if(row)Object.assign(row,value)
      else {data.lab.push(value);keys.set(value,"lab:iqLimit")}
    })
  },section).className="primary"
}
function iqPaint(bar,count,horizontal=false){
  const limit=iqLimit()
  if(count<=limit)return
  const over=el("em",undefined,bar)
  over.className="iq-over"
  over.style[horizontal?"width":"height"]=100*(count-limit)/count+"%"
}
function iqosCard(full=false){
  if(doctor||!db?.owner)return
  if(full&&iqSelected){
    const rowsForDay=iqRows().filter(r=>r.Дата===iqSelected)
    const count=rowsForDay.reduce((n,r)=>n+(r.summary?r.count:1),0)
    const duration=rowsForDay.reduce((n,r)=>n+(r.summary?r.ms:Math.max(0,(r.end??Date.now())-r.start)),0)
    btn("‹ Сегодня",()=>go("today"))
    btn("Весь журнал",()=>go("iqos"))
    el("h3","Сеансы за "+shortDate(iqSelected))
    el("p","Стиков "+count+" · Время "+iqDuration(duration))
    btn("Добавить сеанс",()=>iqManual()).className="primary"
    iqEntries(rowsForDay)
    return
  }
  const list=iqRows(),running=list.find(r=>r.end==null)
  const last=Math.max(0,...list.map(r=>r.summary?r.last||0:r.end||0))
  const card=el("section")
  card.className="iqos-card"
  el("strong","IQOS · Время курения",card)
  const elapsed=el("div","",card),total=el("div","",card)
  btn(running?"Завершить сеанс":"Начать сеанс",()=>{
    if(!card.isConnected||busy||dirty)return
    const now=Date.now()
    if(now<(running?.start||last))return alert("Проверьте время устройства.")
    commit(()=>{if(running)running.end=now;else iqAdd(now,null)})
  },card).className="primary"
  if(!full)btn("Журнал IQOS",()=>go("iqos"),card)
  else btn("Добавить сеанс",()=>iqManual(),card)
  el("small",local?"Локальный профиль · Алматы":"Синхронизация с дневником · Алматы",card)
  function tick(){
    const now=Date.now(),from=iqMidnight(today())
    const stats=iqStats(list,from,from+86400000,now)
    elapsed.textContent=running?"Сеанс · "+iqDuration(now-running.start):last?"С последнего сеанса · "+iqDuration(now-last):"Сеанс не начат"
    total.textContent="Сегодня · "+iqDuration(stats.ms)+" · Сеансов "+stats.count+" из "+iqLimit()
  }
  tick()
  btn("Обновить",()=>{if(!busy&&!dirty)render()},card)
  try{
    const oldKey="iga-iqos-v1:"+db.owner
    const old=JSON.parse(localStorage.getItem(oldKey)||"null")
    if(old&&(old.count||old.start)){
      const key="lab:iqos_old_"+(old.end||old.start)
      if(rows.some(r=>r.key===key))localStorage.removeItem(oldKey)
      else if(!iqAttempted.has(key)&&!dirty&&Number.isFinite(iqMidnight(old.date))&&(!old.start||!running)){
        const owner=db
        queueMicrotask(async()=>{
          if(owner!==db||busy||dirty||!card.isConnected)return
          await commit(()=>{
            const start=iqMidnight(old.date);iqAttempted.add(key)
            const r={iqos:true,summary:true,Дата:old.date,start,end:start,count:old.count||0,ms:old.ms||0,last:old.end||0}
            data.lab.push(r);keys.set(r,key)
            if(old.start&&!list.some(x=>x.start===old.start))iqAdd(old.start,null)
          })
          if(owner===db&&rows.some(r=>r.key===key&&r.value)&&localStorage.getItem(oldKey)===JSON.stringify(old))localStorage.removeItem(oldKey)
        })
      }
    }
  }catch{}
  if(full)iqJournal(list)
  else {
    const nav=el("div",undefined,card)
    nav.className="iq-nav"
    const prev=btn("‹",()=>draw(-7),nav)
    prev.setAttribute("aria-label","Предыдущая неделя IQOS")
    const range=el("strong","",nav)
    range.setAttribute("aria-live","polite")
    const next=btn("›",()=>draw(7),nav)
    next.setAttribute("aria-label","Следующая неделя IQOS")
    const mean=el("strong","",card)
    const comparison=el("small","",card)
    const chart=el("div",undefined,card)
    chart.className="iq-week"
    const reset=btn("Текущая неделя",()=>{iqMonday=null;draw(0)},card)
    function draw(delta){
      const current=calendarWeek(today())[0]
      const monday=scheduleOffset(iqMonday||current,delta)
      iqMonday=monday>=current?null:monday
      const dates=calendarWeek(iqMonday||current)
      next.disabled=!iqMonday
      reset.hidden=!iqMonday
      chart.replaceChildren()
      const now=Date.now()
      const days=dates.map(key=>{
        const t=iqMidnight(key)
        return {key,date:shortDate(key).slice(0,5),...iqStats(list,t,t+86400000,now)}
      })
      range.textContent=shortDate(dates[0]).slice(0,5)+" – "+shortDate(dates[6])+" · Стиков "+days.reduce((n,x)=>n+x.count,0)
      const info=iqComparison(list,dates,today(),now)
      mean.textContent=info.mean
      comparison.textContent=info.comparison
      const peak=Math.max(1,...days.map(x=>x.count))
      chart.setAttribute("aria-label","Количество сеансов IQOS за 7 дней")
      for(const x of days){
        const col=btn("",()=>go("iqos",x.key),chart)
        if(x.key===today())col.setAttribute("aria-current","date")
        col.setAttribute("aria-label","IQOS · "+x.date+" · Сеансов "+x.count+" · "+iqDuration(x.ms))
        col.disabled=x.key>today()
        el("span",col.disabled?"–":x.count,col)
        const track=el("i",undefined,col)
        const fill=el("b",undefined,track)
        fill.style.height=100*x.count/peak+"%"
        iqPaint(fill,x.count)
        el("span",["Вс","Пн","Вт","Ср","Чт","Пт","Сб"][new Date(x.key).getUTCDay()],col)
        el("span",x.date,col)
      }
    }
    draw(0)
    el("small","Красный участок — сверх лимита ("+iqLimit()+" в день). Нажмите на день для просмотра сеансов.",card)
  }
}
function iqJournal(list){
  const panel=el("section")
  panel.className="iqos-card"
  const tabs=el("div",undefined,panel)
  const plot=el("div",undefined,panel)
  const periods={day:"День",week:"Неделя",month:"Месяц",year:"Год"}
  const buttons=Object.keys(periods).map(k=>btn(periods[k],()=>{iqPeriod=k;draw()},tabs))
  function draw(){
    plot.replaceChildren()
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(Object.keys(periods)[i]===iqPeriod)))
    const now=Date.now(),date=today(),mid=iqMidnight(date)
    const bins=[]
    const month=iqMidnight(date.slice(0,7)+"-01")
    const anchor=new Date(month+18000000)
    const monthAt=i=>Date.UTC(anchor.getUTCFullYear(),anchor.getUTCMonth()+i,1)-18000000
    const n={day:24,week:7,month:30,year:12}[iqPeriod]
    function edge(i){
      if(iqPeriod==="year")return monthAt(i-11)
      if(iqPeriod==="day")return mid+i*3600000
      return mid+(1-n+i)*86400000
    }
    const stats=iqStats(list,edge(0),edge(n),now)
    el("p",({day:"Сегодня",week:"Последние 7 дней",month:"Последние 30 дней",year:"Последние 12 месяцев"})[iqPeriod]+" · Сеансов "+stats.count+" · "+iqDuration(stats.ms),plot)
    const split=iqPeriod==="day"?list.filter(r=>!r.summary):list
    for(let i=0;i<n&&edge(i)<=now;i++){
      const t=edge(i),d=iqDate(t)
      const label=iqPeriod==="day"?iqTime(t).slice(0,5):iqPeriod==="year"?d.slice(5,7)+"."+d.slice(0,4):shortDate(d).slice(0,5)
      bins.push({key:d,label,...iqStats(split,t,edge(i+1),now)})
    }
    const peak=Math.max(1,...bins.map(x=>x.count))
    el("small","Период · Стики · Время курения",plot)
    const bars=el("div",undefined,plot)
    bars.className="iq-bars"
    for(const x of bins.slice().reverse()){
      const daily=iqPeriod==="week"||iqPeriod==="month"
      const row=daily?btn("",()=>go("iqos",x.key),bars):el("div",undefined,bars)
      row.className="iq-bin"
      el("span",x.label,row)
      const track=el("i",undefined,row)
      const fill=el("b",undefined,track)
      fill.style.width=100*x.count/peak+"%"
      if(daily)iqPaint(fill,x.count,true)
      el("strong",x.count,row)
      el("span",iqDuration(x.ms),row)
    }
    if(split!==list&&list.some(r=>r.summary&&r.Дата===date&&r.count))el("small","Прежний итог учтён за день без разбивки по часам.",plot)
  }
  draw()
  el("h3","Все сеансы")
  iqEntries(list)
}
function iqEntries(list){
  if(list.some(r=>r.estimated))el("small","≈ — примерная длительность. Итоги включают эти оценки.")
  if(!list.length)el("p","Сеансов пока нет.")
  for(const r of list){
    if(r.summary&&!r.count)continue
    const row=el("div")
    row.className="iq-entry"
    el("strong",shortDate(r.Дата)+(r.summary?" · Прежний итог": " · "+iqTime(r.start)),row)
    el("div",r.summary?"Сеансов "+r.count+" · "+iqDuration(r.ms):r.end==null?"Идёт сейчас":(r.estimated?"≈ ":"")+iqDuration(r.end-r.start),row)
    if(!r.summary){
      const actions=el("div",undefined,row)
      if(r.end!=null)btn("Изменить",()=>iqManual(r),actions)
      btn("Удалить",()=>{
        if(!busy&&!doctor&&row.isConnected&&confirm("Удалить сеанс IQOS за "+shortDate(r.Дата)+" в "+iqTime(r.start)+" на всех синхронизированных устройствах?")){
          const i=data.lab.indexOf(r)
          if(i>=0)commit(()=>data.lab.splice(i,1))
        }
      },actions)
    }
  }
}
function reminderTestMessage(worker,message){
 return new Promise((resolve,reject)=>{
   const ch=new MessageChannel()
   const timer=setTimeout(()=>{ch.port1.close();reject(Error())},10000)
   ch.port1.onmessage=e=>{clearTimeout(timer);ch.port1.close();resolve(e.data)}
   worker.postMessage(message,[ch.port2])
 })
}
function reminderTestCard(){
 if(doctor||!Number(localStorage.getItem("iga-demo-pair")))return
 const card=el("section")
 card.className="card"
 el("h2","Тест уведомлений",card)
 const note=el("p","Нажимайте по одной кнопке и проверяйте значок и центр уведомлений. Записи в журнал не создаются.",card)
 for(const [bit,route,label] of [[1,"test-monitor","Тест · Измерения внесены"],[2,"test-med","Тест · Принял"]]){
   if(!(Number(localStorage.getItem("iga-demo-pair"))&bit))continue
   const b=btn(label,async()=>{
     b.disabled=true
     try{
       const reg=await navigator.serviceWorker.ready
       await reminderTestMessage(reg.active,{type:"iga-completed",routes:[route]})
       const left=Number(localStorage.getItem("iga-demo-pair"))&~bit
       if(left)localStorage.setItem("iga-demo-pair",String(left))
       else localStorage.removeItem("iga-demo-pair")
       b.remove()
       note.textContent=left?"Осталась одна тестовая отметка. Проверьте счётчик.":"Тест завершён. Проверьте значок и центр уведомлений."
     }catch{b.disabled=false;note.textContent="Нет ответа. Повторите отметку."}
   },card)
 }
}
function overview() {
  reminderTestCard()
  const date = today();
  agendaCard(date)
  const scheduledToday = dailyMeds(date);
  const done = scheduledToday.filter(
    (m) => data.logs[date + "|" + m.id]?.status === "Принял",
  ).length;
  const card = el("section");
  card.className = "today-card";
  el(
    "small",
    new Intl.DateTimeFormat("ru", {
      dateStyle: "full",
      timeZone: "UTC",
    }).format(new Date(date + "T12:00:00Z")),
    card,
  );
  el("h3", "Приём лекарств сегодня", card);
  el(
    "p",
    scheduledToday.length
      ? "Принято " + done + " из " + scheduledToday.length + " · Без отметки " + scheduledToday.filter(m=>!data.logs[date+"|"+m.id]?.status).length
      : "Нет запланированных приёмов",
    card,
  );
  if (scheduledToday.length) {
    const progress = el("progress", undefined, card);
    progress.max = scheduledToday.length;
    progress.value = done;
    progress.setAttribute("aria-label", "Приём лекарств за сегодня");
  }
  btn(
    "Открыть расписание",
    () => {
      day = date;
      go("med");
    },
    card,
  ).className = "primary";
  const summary=el("div")
  summary.className="day-summary"
  summary.append(card)
  monitorCard(date,summary);
  if(!doctor){
    const actions=el("div")
    actions.className="day-actions"
    btn("＋ Внести показатели",()=>{tab="health";page=0;recordForm("health",healthFields(date))},actions)
    if(!local&&!expired&&auth)btn("＋ Загрузить документ",()=>go("inbox"),actions).className="inbox-open"
    else btn("Открыть документы",()=>go("photo"),actions)
  }
  examReminders(date);
  wellnessCharts(date);
  iqosCard()
}
const wellnessMetrics = [
  ["pulse", "♥", "Пульс", "уд/мин", "Пульс"],
  [
    "pressure",
    "АД",
    "Артериальное давление",
    "мм рт. ст.",
    "АД верхнее",
    "АД нижнее",
  ],
  ["temperature", "°C", "Температура", "°C", "Температура °C"],
  ["weight", "кг", "Вес", "кг", "Вес кг"],
  ["oxygen", "O₂", "Сатурация", "%", "SpO2 %"],
];
const wellnessNumber = new Intl.NumberFormat("ru", {
  maximumFractionDigits: 1,
});
const wellnessDateLabel = new Intl.DateTimeFormat("ru", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const wellnessMonthLabel = new Intl.DateTimeFormat("ru", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
function calendarWeek(selected) {
  const start = new Date(selected + "T12:00:00Z");
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setUTCDate(day.getUTCDate() + index);
    return day.toISOString().slice(0, 10);
  });
}
function wellnessBuckets(date, period, selected) {
  const groups = new Map();
  for (const record of data.health) {
    if (record["Дата"] > date) continue;
    const key = period === "year" ? record["Дата"].slice(0, 7) : record["Дата"];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  if (period === "day") {
    return (groups.get(selected ?? date) ?? [])
      .sort((a, b) =>
        String(a["Время"] ?? "").localeCompare(String(b["Время"] ?? "")),
      )
      .map((record) => ({
        label: record["Время"] || "Без времени",
        records: [record],
      }));
  }
  if (period === "week" && selected)
    return calendarWeek(selected).map((key) => ({
      key,
      label: shortDate(key).slice(0, 5),
      fullLabel: wellnessDateLabel.format(new Date(key + "T12:00:00Z")),
      records: groups.get(key) ?? [],
    }));
  const anchor = new Date((selected ? selected + "-01" : date) + "T12:00:00Z");
  const month = new Intl.DateTimeFormat("ru", {
    month: "short",
    timeZone: "UTC",
  });
  const yearly = period === "year";
  const count = selected
    ? selected === date.slice(0, 7)
      ? Number(date.slice(8))
      : new Date(
          Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0),
        ).getUTCDate()
    : { week: 7, month: 30, year: 12 }[period];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(anchor);
    if (yearly) d.setUTCMonth(d.getUTCMonth() + i - count + 1, 1);
    else d.setUTCDate(selected ? i + 1 : d.getUTCDate() + i - count + 1);
    const key = d.toISOString().slice(0, yearly ? 7 : 10);
    return {
      label: yearly ? month.format(d) : shortDate(key).slice(0, 5),
      key,
      fullLabel: yearly
        ? wellnessMonthLabel.format(d)
        : wellnessDateLabel.format(d),
      records: groups.get(key) ?? [],
    };
  });
}
function wellnessCharts(date) {
  const section = el("section");
  section.className = "wellness";
  el("h3", "Динамика самочувствия", section);
  const picker = el("div", undefined, section);
  picker.className = "period-picker";
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Период графиков");
  const periodLabel = el("p", undefined, section);
  periodLabel.tabIndex = -1;
  const detailControls = el("div", undefined, section);
  detailControls.className = "wellness-detail-controls";
  const content = el("div", undefined, section);
  content.className = "wellness-grid";
  for (const [period, title] of [
    ["day", "День"],
    ["week", "Неделя"],
    ["month", "Месяц"],
    ["year", "Год"],
  ]) {
    const button = btn(
      title,
      () => {
        wellnessPeriod = period;
        wellnessDetails = [];
        update();
      },
      picker,
    );
    button.dataset.period = period;
  }
  function update() {
    for (const button of picker.children)
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.period === wellnessPeriod),
      );
    const selected = wellnessDetails.at(-1);
    const period = selected?.period ?? wellnessPeriod;
    periodLabel.textContent = selected
      ? selected.label
      : {
          day: "Сегодня · " + shortDate(date),
          week: "Последние 7 дней · среднее за день",
          month: "Последние 30 дней · среднее за день",
          year: "Последние 12 месяцев · среднее за месяц",
        }[period];
    detailControls.replaceChildren();
    if (selected)
      btn(
        "‹ К предыдущему графику",
        () => {
          wellnessDetails.pop();
          update();
          focusPeriod();
        },
        detailControls,
      );
    if (period !== "day")
      el(
        "small",
        {
          year: "Нажмите на график, чтобы открыть месяц.",
          month:
            "Наведите, чтобы увидеть график дня. Нажмите, чтобы открыть его неделю.",
          week: "Наведите, чтобы увидеть график дня. Нажмите, чтобы открыть его измерения.",
        }[period],
        detailControls,
      );
    const buckets = wellnessBuckets(date, period, selected?.key);
    const open =
      period === "day"
        ? null
        : (point) => {
            const week = period === "month" ? calendarWeek(point.key) : null;
            wellnessDetails.push({
              period: period === "year" ? "month" : week ? "week" : "day",
              key: point.key,
              label: week
                ? "Неделя · " + shortDate(week[0]) + " — " + shortDate(week[6])
                : point.fullLabel,
            });
            update();
            focusPeriod();
          };
    content.replaceChildren();
    for (const metric of wellnessMetrics)
      wellnessChart(metric, buckets, content, open, date, period);
  }
  function focusPeriod() {
    periodLabel.focus({ preventScroll: true });
    periodLabel.scrollIntoView({ block: "nearest" });
  }
  update();
}
function measurementMean(records, field) {
  const values = records
    .map((r) =>
      String(r[field] ?? "")
        .trim()
        .replace(",", "."),
    )
    .filter(Boolean)
    .map(Number)
    .filter(Number.isFinite);
  return values.length
    ? values.reduce((a, b) => a + b, 0) / values.length
    : null;
}
function wellnessPoints(buckets, fields) {
  return buckets.map(({ label, key, fullLabel, records }) => ({
    label,
    key,
    fullLabel,
    values: fields.map((field) => measurementMean(records, field)),
  }));
}
const hasMeasurements = (point) => point.values.some((value) => value !== null);
function chartCanvas(parent) {
  const canvas = el("canvas", undefined, parent);
  canvas.width = 600;
  canvas.height = 170;
  canvas.setAttribute("aria-hidden", "true");
  return canvas;
}
function wellnessChart(
  [key, icon, title, unit, ...fields],
  buckets,
  parent,
  open,
  date,
  period,
) {
  const card = el("article", undefined, parent);
  card.dataset.metric = key;
  const heading = el("div", undefined, card);
  heading.className = "metric-heading";
  const badge = el("span", icon, heading);
  badge.className = "metric-icon";
  badge.setAttribute("aria-hidden", "true");
  el("h4", title, heading);
  const points = wellnessPoints(buckets, fields);
  const recorded = points.filter(hasMeasurements);
  if (!recorded.length) return el("p", "За этот период нет записей", card);
  const format = (values) =>
    values
      .map((v) => (v === null ? "—" : wellnessNumber.format(v)))
      .join(" / ");
  const last = recorded.at(-1);
  el("strong", format(last.values) + " " + unit, card).className =
    "metric-value";
  el("small", last.label, card);
  const plot = el("div", undefined, card);
  plot.className = "chart-plot";
  const canvas = chartCanvas(plot);
  drawWellness(canvas, points, fields.length);
  const readPoint = (point) =>
    (point.fullLabel ?? point.label) +
    " · " +
    format(point.values) +
    " " +
    unit;
  const hint = el("p", undefined, card);
  hint.className = "chart-hint";
  const peek = el("div", undefined, plot);
  peek.className = "chart-peek";
  peek.hidden = true;
  const peekPeriod = period === "year" ? "month" : "day";
  function showPreview(point) {
    peek.replaceChildren();
    peek.hidden = !point;
    if (!point) return;
    el("strong", point.fullLabel, peek);
    const previewPoints = wellnessPoints(
      wellnessBuckets(date, peekPeriod, point.key),
      fields,
    );
    const count = previewPoints.filter(hasMeasurements).length;
    if (!count) {
      el("small", "За этот период нет записей", peek);
      return;
    }
    const preview = chartCanvas(peek);
    drawWellness(preview, previewPoints, fields.length);
    el("small", unit + " · точек " + count, peek);
  }
  const indexAt = (event) => {
    const rect = canvas.getBoundingClientRect();
    const coordinate =
      ((event.clientX - rect.left) * canvas.width) / rect.width;
    return points.length === 1
      ? 0
      : Math.min(
          points.length - 1,
          Math.max(
            0,
            Math.round(((coordinate - 72) / 504) * (points.length - 1)),
          ),
        );
  };
  let active = -1;
  function showPoint(index) {
    if (index === active) return;
    active = index;
    const point = points[index];
    if (open) showPreview(point);
    else hint.textContent = point ? readPoint(point) : "";
    drawWellness(canvas, points, fields.length, index);
  }
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "touch") showPoint(indexAt(event));
  });
  canvas.addEventListener("pointerleave", () => showPoint(-1));
  canvas.addEventListener("click", (event) => {
    const index = indexAt(event);
    if (open) open(points[index]);
    else showPoint(index);
  });
  if (open) canvas.classList.add("chart-drilldown");
  if (fields.length === 2) {
    const legend = el("div", undefined, card);
    legend.className = "pressure-legend";
    el("small", "Верхнее", legend);
    el("small", "Нижнее", legend);
  }
  const details = el("details", undefined, card);
  el("summary", "Значения", details);
  const list = el("ul", undefined, details);
  for (const point of recorded) {
    const item = el("li", undefined, list);
    if (open)
      btn(readPoint(point), () => open(point), item).className =
        "chart-value-link";
    else item.textContent = readPoint(point);
  }
}
function drawWellness(canvas, points, seriesCount, active = -1) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  let low = Infinity,
    high = -Infinity;
  for (const point of points)
    for (const value of point.values)
      if (value !== null) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
  const pad = (high - low) * 0.14 || Math.max(0.5, Math.abs(high) * 0.02);
  const x = (i) =>
    points.length === 1 ? 324 : 72 + (i * 504) / (points.length - 1);
  const y = (v) => 135 - ((v - low + pad) * 124) / (high - low + 2 * pad);
  ctx.font = "22px system-ui";
  ctx.textAlign = "left";
  const colors = getComputedStyle(canvas);
  ctx.fillStyle = colors.color;
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "rgba(128,139,164,.45)";
  if (active >= 0) {
    ctx.beginPath();
    ctx.moveTo(x(active), 10);
    ctx.lineTo(x(active), 140);
    ctx.stroke();
  }
  for (const value of new Set([low, high])) {
    ctx.fillText(wellnessNumber.format(value), 0, y(value), 64);
    ctx.beginPath();
    ctx.moveTo(72, y(value));
    ctx.lineTo(576, y(value));
    ctx.stroke();
  }
  if (points.length > 1) {
    ctx.fillText(points[0].label, x(0), 156, 176);
    ctx.textAlign = "right";
    ctx.fillText(points.at(-1).label, x(points.length - 1), 156, 176);
  }
  for (let series = 0; series < seriesCount; series++) {
    const color = colors
      .getPropertyValue(series ? "--metric-secondary" : "--metric")
      .trim();
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (seriesCount === 1) {
      const fill = ctx.createLinearGradient(0, 12, 0, 140);
      fill.addColorStop(0, color + "55");
      fill.addColorStop(1, color + "00");
      ctx.fillStyle = fill;
      let start = null;
      for (let i = 0; i <= points.length; i++) {
        const value = points[i]?.values[series];
        if (value == null) {
          if (start !== null) {
            ctx.lineTo(x(i - 1), 140);
            ctx.lineTo(x(start), 140);
            ctx.closePath();
            ctx.fill();
            start = null;
          }
        } else if (start === null) {
          start = i;
          ctx.beginPath();
          ctx.moveTo(x(i), y(value));
        } else ctx.lineTo(x(i), y(value));
      }
      ctx.fillStyle = color;
    }
    ctx.beginPath();
    let contiguous = false;
    points.forEach((point, i) => {
      const value = point.values[series];
      if (value === null) {
        contiguous = false;
        return;
      }
      if (contiguous) ctx.lineTo(x(i), y(value));
      else ctx.moveTo(x(i), y(value));
      contiguous = true;
    });
    ctx.stroke();
    points.forEach((point, i) => {
      const value = point.values[series];
      if (value === null) return;
      ctx.beginPath();
      ctx.arc(x(i), y(value), 5, 0, 2 * Math.PI);
      ctx.fill();
    });
  }
}
let chatSession=null;
function openGuestChat(){
  if(!chatSession)return;
  if(data)return go("chat");
  tab="chat";main.replaceChildren();el("h2","Связь с пациентом");chatPage();
}
function mailRpc(p){
  return shareRPC({p:{...chatSession,...p}},doctor?null:db,"mail");
}
let chatCount=0;
function showUnread(n){
  chatCount=n;
  for(const b of document.querySelectorAll('[data-mail-count]'))b.textContent=n?" · "+n:"";
}
async function countMail(){
  if(document.hidden||(!chatSession&&(doctor||local||!db||expired))||tab==="chat")return;
  const user=db;
  try{const r=await mailRpc({});if(user===db)showUnread(r.count)}catch{showUnread(0)}
}
setInterval(countMail,30000);
function mailControls(panel){
  const hint=el("p","",panel);
  if(!navigator.serviceWorker||!window.PushManager||!window.Notification){
    hint.textContent="Для push на iPhone откройте приложение с экрана «Домой».";
    return;
  }
  let reg,sub,state;
  const toggle=btn("Уведомления о сообщениях",async()=>{
    toggle.disabled=true;
    try{
      if(!state)throw Error();
      if(!state.on && await Notification.requestPermission()!=="granted")throw Error();
      sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:state.key});
      state=await mailRpc({sub:sub.toJSON(),enable:!state.on});
      paint();
    }catch{hint.textContent="Не удалось изменить подписку. Проверьте разрешения и доступ к переписке."}
    finally{toggle.disabled=false}
  },panel);
  toggle.disabled=true;
  function paint(){
    hint.textContent=state.on?"Push о сообщениях включены":"Push о сообщениях выключены";
    toggle.textContent=state.on?"Выключить push":"Включить push";
    toggle.disabled=false;
  }
  (async()=>{
    reg=await navigator.serviceWorker.ready;
    sub=await reg.pushManager.getSubscription();
    if(!panel.isConnected)return;
    state=await mailRpc({sub:sub?.toJSON()});
    paint();
  })().catch(()=>hint.textContent="Подписка недоступна. Проверьте доступ к переписке.");
}
function chatPage(){
  if(doctor?!chatSession:local||expired||!auth)return note("Для переписки нужен вход в облачный профиль.");
  const owner=doctor?null:db, session=chatSession;
  const panel=el("article"),status=el("p","Загрузка…",panel);
  status.role="status";
  const controls=el("div",undefined,panel);
  const list=el("div",undefined,panel);
  list.className="chat-list";
  list.setAttribute("aria-label","История переписки");
  const form=el("form",undefined,panel);
  form.hidden=true;
  const kinds={message:"Сообщение",question:"Вопрос",symptom:"Жалоба",advice:"Рекомендация"};
  const kind=el("select",undefined,el("label","Тип сообщения",form));
  for(const k of ["message","question",doctor?"advice":"symptom"])el("option",kinds[k],kind).value=k;
  const input=el("textarea",undefined,el("label","Текст сообщения",form));
  input.maxLength=3000;
  input.rows=3;
  input.required=true;
  let nonce=crypto.randomUUID(),link=null,pending=false,before=null;
  input.oninput=kind.onchange=()=>{dirty=!!input.value;nonce=crypto.randomUUID()};
  const send=el("button","Отправить",form);
  send.className="primary";
  const feedback=el("p","",panel);
  feedback.role="status";
  const refreshChat=btn("Обновить",()=>load(),panel);
  const alerts=el("details",undefined,panel);
  el("summary","Уведомления о сообщениях",alerts);
  alerts.ontoggle=()=>{if(alerts.open){alerts.ontoggle=null;mailControls(alerts)}};
  el("small","Для несрочных вопросов. Переписка хранится в облаке. Рекомендации не меняют назначения автоматически.",panel);
  form.onsubmit=e=>{
    e.preventDefault();
    if(input.value.trim())load({body:input.value.trim(),kind:kind.value,nonce});
  };
  async function load(action={},auto=false){
    if(pending||!panel.isConnected)return;
    pending=true;
    if(!auto)feedback.textContent="";
    send.disabled=refreshChat.disabled=true;
    if(action.body)input.disabled=kind.disabled=true;
    try{
      const result=await shareRPC({p:{link,...session,...action}},owner,"chat");
      if(!panel.isConnected)return;
      if(action.body){
        input.value="";dirty=false;nonce=crypto.randomUUID();
        feedback.textContent="Отправлено";
      }
      if(link && link!==result.link && input.value){
        input.value="";dirty=false;
        feedback.textContent="Гостевая запись изменилась. Черновик сброшен.";
      }
      link=result.link;
      controls.replaceChildren();
      if(!doctor){
        status.textContent=!link?"Создайте гостевой вход для врача.":!result.allow?"Переписка выключена.":result.active?"Переписка доступна гостю.":"Гостевой вход закрыт. Врач увидит сообщения после открытия доступа.";
        if(link)btn(result.allow?"Выключить переписку":"Включить переписку",()=>{
          if(result.allow||confirm("Все, кто войдёт под этим guest, смогут читать историю этой переписки и отвечать. Включить?"))load({allow:!result.allow});
        },controls);
        btn("Гостевой доступ",()=>go("guest"),controls);
      }else status.textContent="Переписка с пациентом";
      form.hidden=!result.allow;
      alerts.hidden=!result.allow;
      if(action.before)btn("К последним",()=>load(),controls);
      if(result.items.length===50)btn("Ранее",()=>load({before:result.items[0].id}),controls);
      if(auto && list.dataset.last===String(result.items.at(-1)?.id)){mark();return}
      before=action.before||null;
      list.dataset.last=String(result.items.at(-1)?.id);
      const bottom=list.scrollHeight-list.clientHeight-list.scrollTop<30;
      const pos=list.scrollTop;
      list.replaceChildren();
      if(!result.items.length)el("p","Сообщений пока нет.",list);
      for(const m of result.items){
        const bubble=el("div",undefined,list);
        bubble.className=m.guest===doctor?"mine":"theirs";
        el("strong",(m.guest?"Гость":"Пациент")+" · "+kinds[m.kind],bubble);
        el("div",m.body,bubble);
        el("small",(m.archived?"Архив · ":"")+new Date(m.sent).toLocaleString("ru",{dateStyle:"short",timeStyle:"short"}),bubble);
      }
      list.scrollTop=!auto||bottom?list.scrollHeight:pos;
      mark();
    }catch{
      status.textContent=doctor?"Переписка недоступна. Проверьте связь и разрешение пациента.":"Не удалось обновить переписку. Проверьте соединение.";
      if(action.body)feedback.textContent="Отправка не подтверждена. Повторите попытку.";
      if(doctor){list.replaceChildren();delete list.dataset.last;form.hidden=true}
    }finally{pending=false;send.disabled=refreshChat.disabled=input.disabled=kind.disabled=false}
  }
  let seen="";
  function mark(){
    const id=list.dataset.last;
    if(!id||id==="undefined"||id===seen||before||document.hidden||list.scrollHeight-list.clientHeight-list.scrollTop>30)return;
    seen=id;
    mailRpc({read:id}).then(r=>{if(panel.isConnected)showUnread(r.count)}).catch(()=>seen="");
  }
  list.onscroll=mark;
  load();
  const timer=setInterval(()=>{
    if(!panel.isConnected)return clearInterval(timer);
    if(!document.hidden)load({before},true);
  },15000);
}
function journal() {
  countMail();
  el("h3","Здоровье и обследования")
  cards([
    ["health", "Измерения и симптомы"],
    ...((doctor?chatSession:!local)?[["chat","Переписка"]]:[]),
    ...(!doctor?[["iqos","Сеансы и время курения"]]:[]),
    ["lab", "Анализы, консультации и план"],
  ])
  el("h3","Лекарства")
  cards([
    ["stock", "Упаковки и остатки"],
    ["history", "Приёмы и пропуски по дням"],
  ])
  el("h3",doctor?"Медицинские документы":"Документы и страхование")
  cards([
    ["photo", "Бланки, заключения и фото"],
    ...(!doctor ? [["directory", "Полисы, клиники и врачи"]] : []),
  ]);
}
const partSize = 750000;
async function shareRPC(args, owner, live = false) {
  const headers = { apikey: publishable, "Content-Type": "application/json" };
  if (owner) {
    const session = (await auth.getSession()).data.session;
    check(db === owner && session?.user.id === owner.owner);
    headers.Authorization = "Bearer " + session.access_token;
  }
  const response = await fetch(
    project +
      "/rest/v1/rpc/iga_share_" +
      (typeof live === "string"
        ? live
        : (live ? "live_" : "") + (owner ? "manage" : "read")),
    {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(60000),
    },
  );
  if(!response.ok && live==="guest_manage"){
    const code=(await response.json().catch(()=>null))?.code;
    throw Object.assign(new Error("Guest RPC"),{rpcCode:/^[A-Z0-9]{5}$/.test(code)?code:String(response.status)});
  }
  check(response.ok && (!owner || db === owner));
  return response.json();
}
async function shareKey(bytes, usage) {
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [usage]);
}
const shareParams = (token, seq, iv) => ({
  name: "AES-GCM",
  iv,
  additionalData: new TextEncoder().encode(token + ":" + seq),
});
async function sealPart(key, token, seq, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(shareParams(token, seq, iv), key, plain),
  );
  let text = String.fromCharCode(...iv);
  for (let i = 0; i < cipher.length; i += 24576)
    text += String.fromCharCode(...cipher.subarray(i, i + 24576));
  return btoa(text);
}
async function openPart(key, token, seq, body) {
  const buffer = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.decrypt(
    shareParams(token, seq, buffer.subarray(0, 12)),
    key,
    buffer.subarray(12),
  );
}
const liveManage = (owner, act, p = {}) => shareRPC({ act, p }, owner, true);
const liveDate = (d) =>
  d === "infinity" ? "до отключения" : "до " + new Date(d).toLocaleString("ru");
const fromHex = (s) => Uint8Array.from(s.match(/../g), (v) => parseInt(v, 16));
let liveBusy = null;
// Repeating the first encrypted index tag marks the end of the index.
// The repeated reference costs no extra upload or download.
function indexSize(parts){
  return parts.indexOf(parts[0],1);
}
const sharedFiles=new WeakMap();
async function resolveDocument(doc,active){
  const loader=sharedFiles.get(doc);
  return loader?loader(active):doc;
}
async function publishLive(
  owner,
  link,
  hours,
  progress = () => {},
  manage = liveManage,
) {
  const list = await owner.all();
  check(owner === db && !list.some((r) => r.op || blocked(r)));
  const rev = list.reduce((n, r) => n + r.version, 0);
  const lazy=manage===guestManage;
  if (hours === undefined && (!link.active || (rev === link.rev && (!lazy||indexSize(link.parts)>0)))) return;
  const { token, secret, epoch } = link;
  const key = await shareKey(fromHex(secret), "encrypt");
  const known = new Set(link.parts),
    parts = [];
  const values = list
    .filter((r) => r.value)
    .map(({ key, value }) => ({ key, value }));
  const heavy = (r) => r.value.fileData || r.value.image;
  const index=values.filter(r=>!heavy(r));
  const groups=values.filter(heavy).map(r=>[r]);
  if(!lazy)groups.unshift(index);
  else groups.push(index);
  for (const [i, group] of groups.entries()) {
    const start=parts.length;
    check(owner === db);
    progress("Обновление данных · " + (i + 1) + " / " + groups.length);
    const bytes = await new Response(
      new Blob([JSON.stringify(group) + "\n"])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer();
    for (let offset = 0; offset < bytes.byteLength; offset += partSize) {
      const plain = new Uint8Array(
        1 + Math.min(partSize, bytes.byteLength - offset),
      );
      plain[0] = offset === 0 ? 1 : 0;
      plain.set(new Uint8Array(bytes, offset, plain.length - 1), 1);
      const tag = await sha(secret + (await sha(plain)));
      parts.push(tag);
      check(parts.length <= 256);
      if (!known.has(tag)) {
        const body = await sealPart(key, token, tag, plain);
        check(await manage(owner, "put", { token, epoch, tag, body }));
        known.add(tag);
      }
    }
    if(lazy && group!==index){
      const {key,value}=group[0];
      const {fileData,image,...meta}=value;
      index.push({key,value:meta,start,count:parts.length-start});
    }else if(lazy){
      const tags=parts.splice(start);
      parts.unshift(...tags,tags[0]);
      check(parts.length<=256);
    }
  }
  check(
    await manage(owner, hours === undefined ? "publish" : "enable", {
      token,
      epoch,
      hours,
      rev,
      parts,
    }),
  );
}
async function updateLive(owner) {
  if (liveBusy || owner !== db || local || expired) return;
  const job = {};
  liveBusy = job;
  try {
    await Promise.all(
      [liveManage, guestManage].map(async (manage) => {
        const link = await manage(owner, "get");
        if (link?.active)
          await publishLive(owner, link, undefined, undefined, manage);
      }),
    );
    if (db === owner) document.querySelector("#live-warning")?.remove();
  } catch {
    if (db === owner && !document.querySelector("#live-warning")) {
      const warning = el(
        "small",
        "Не удалось проверить обновление ссылки врача. Повторим после синхронизации.",
        document.querySelector("header"),
      );
      warning.id = "live-warning";
    }
  } finally {
    if (liveBusy === job) liveBusy = null;
  }
}
function drawDoctorQR(address, dialog) {
  const qr = qrcode(0, "Q");
  qr.addData(address, "Byte");
  qr.make();

  dialog.classList.add("doctor-qr");
  const canvas = el("canvas", undefined, dialog);
  canvas.setAttribute("aria-label", "Постоянная ссылка на дневник");
  const size = qr.getModuleCount(),
    scale = 10;
  canvas.width = canvas.height = (size + 8) * scale;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (qr.isDark(y, x))
        ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);

  return canvas;
}
function quickDoctor() {
  const dialog = labDialog("QR-код для врача");
  dialog.classList.add("quick-doctor");
  const hide = () => {
    if (document.hidden) dialog.close();
  };
  document.addEventListener("visibilitychange", hide);
  dialog.addEventListener(
    "close",
    () => {
      document.removeEventListener("visibilitychange", hide);
      if (!main.querySelector("dialog[open]")) dirty = false;
    },
    { once: true },
  );
  livePanel(db, dialog, true);
}
function livePanel(owner, section, quick = false) {
  const box = el("div", undefined, section);
  box.className = "live-link";
  if (!quick) el("h4", "Постоянная ссылка", box);
  const warning = el(
    "p",
    "Без входа. Любой со ссылкой видит все медицинские разделы, фото и документы, включая ФИО и ИИН. Новые записи доступны после синхронизации и загрузки. Сохранённые копии отозвать нельзя.",
    box,
  );
  const status = el("p", "Проверка доступа…", box),
    controls = el("div", undefined, box);
  status.role = "status";
  async function runAction(fn) {
    dirty = true;
    controls.inert = true;
    try {
      await fn();
      await load();
    } catch {
      status.textContent =
        "Не удалось подтвердить изменение. Проверьте сеть и состояние доступа.";
      controls.replaceChildren();
      btn("Проверить доступ", load, controls);
    } finally {
      controls.inert = false;
    }
  }
  let watch;
  async function load() {
    clearTimeout(watch);
    if (!box.isConnected) return;
    let link;
    try {
      link = await liveManage(owner, "get");
    } catch {
      status.textContent =
        "Состояние доступа неизвестно. Проверьте соединение.";
      controls.replaceChildren();
      btn("Повторить проверку", load, controls);
      return;
    }
    controls.replaceChildren();
    warning.hidden = false;
    if (!link) {
      status.textContent = "Доступ закрыт. Ссылка ещё не создана.";
      btn(
        "Создать постоянную ссылку",
        () =>
          runAction(async () => {
            check(
              await liveManage(owner, "create", {
                secret: hex(crypto.getRandomValues(new Uint8Array(32))),
              }),
            );
          }),
        controls,
      );
      return;
    }
    const { token, secret } = link;
    const address =
      "https://rman9ik.github.io/iga-health/?doctor=live#" +
      token +
      "." +
      secret;
    const state = () => {
      const active =
        link.active &&
        (link.until === "infinity" || Date.parse(link.until) > Date.now());
      status.textContent = active
        ? "Доступ открыт · " + liveDate(link.until)
        : "Доступ закрыт";
      status.dataset.open = String(active);
      return active;
    };
    const active = state();
    if (quick && active) {
      warning.hidden = true;
      drawDoctorQR(address, controls);
      el(
        "small",
        "Наведите камеру на код. Показывайте его только врачу.",
        controls,
      );
      btn(
        "Закрыть доступ",
        () =>
          runAction(async () => {
            clearTimeout(watch);
            check(await liveManage(owner, "off", { token }));
          }),
        controls,
      ).className = "live-off";
      watch = setTimeout(
        load,
        link.until === "infinity"
          ? 15000
          : Math.min(
              15000,
              Math.max(1000, Date.parse(link.until) - Date.now() + 100),
            ),
      );
      return;
    }
    if (active) {
      el(
        "small",
        "Последняя публикация · " + new Date(link.stamp).toLocaleString("ru"),
        controls,
      );
      btn(
        "Закрыть доступ",
        () =>
          runAction(async () => {
            check(await liveManage(owner, "off", { token }));
          }),
        controls,
      ).className = "live-off";
      if (link.until !== "infinity")
        setTimeout(
          () => {
            if (
              box.isConnected &&
              status.dataset.open === "true" &&
              controls.contains(duration)
            )
              load();
          },
          Math.max(0, Date.parse(link.until) - Date.now() + 1000),
        );
    }
    const duration = el("select", undefined, controls);
    duration.setAttribute("aria-label", "Срок доступа");
    for (const [n, title] of [
      [1, "На 1 час"],
      [24, "На сутки"],
      [168, "На неделю"],
      [0, "До ручного отключения"],
    ])
      duration.add(new Option(title, n));
    duration.value = quick ? "1" : "24";
    btn(
      quick
        ? "Открыть доступ и показать QR-код"
        : active
          ? "Обновить данные и срок"
          : "Открыть доступ",
      () => {
        if (
          !navigator.onLine ||
          !verified ||
          rows.some((r) => blocked(r) || r.op)
        ) {
          status.textContent = "Дождитесь полной синхронизации без конфликтов.";
          return;
        }
        if (
          !confirm(
            "Открыть все медицинские данные, включая новые записи и документы, каждому со ссылкой? " +
              duration.selectedOptions[0].text +
              " с момента публикации. Все прежние получатели также получат доступ.",
          )
        )
          return;
        runAction(() =>
          publishLive(
            owner,
            link,
            Number(duration.value),
            (s) => (status.textContent = s),
          ),
        );
      },
      controls,
    ).className = "primary";
    if (quick) return;
    btn(
      "Показать QR-код",
      () => {
        const dialog = labDialog("QR-код для врача");
        const canvas = drawDoctorQR(address, dialog);
        const caption = el("strong", "Проверка доступа…", dialog);
        el(
          "p",
          "Наведите камеру телефона на код. Показывайте его только врачу. Снимок кода даёт тот же доступ, что и ссылка.",
          dialog,
        );
        async function checkAccess() {
          if (!dialog.isConnected) return cleanup();
          try {
            const current = await liveManage(owner, "get");
            if (!current || current.token !== token) return dialog.close();
            caption.textContent = current.active
              ? "Доступ открыт · " + liveDate(current.until)
              : "Доступ закрыт. Чтобы врач увидел записи, откройте доступ в настройках.";
          } catch {
            caption.textContent =
              "Не удалось проверить доступ. Проверьте сеть.";
          }
        }
        const hide = () => {
          if (document.hidden) dialog.close();
        };
        document.addEventListener("visibilitychange", hide);
        const poll = setInterval(checkAccess, 15000);
        function cleanup() {
          clearInterval(poll);
          document.removeEventListener("visibilitychange", hide);
          canvas.width = 0;
        }
        dialog.addEventListener("close", cleanup, { once: true });
        checkAccess();
      },
      controls,
    );
    const copy = btn(
      "Копировать постоянную ссылку",
      async () => {
        try {
          await navigator.clipboard.writeText(address);
          copy.textContent = "Ссылка скопирована";
        } catch {
          const input = field(controls, "Скопируйте ссылку", "text", address);
          input.readOnly = true;
          input.select();
        }
      },
      controls,
    );
    if (navigator.share)
      btn(
        "Поделиться постоянной ссылкой",
        () => navigator.share({ url: address }).catch(() => {}),
        controls,
      );
    btn("Проверить доступ", load, controls);
    btn(
      "Удалить постоянную ссылку",
      () => {
        if (
          confirm(
            "Навсегда отключить этот адрес? Записи дневника сохранятся. Новую ссылку нужно будет передать заново.",
          )
        )
          runAction(async () => {
            check(await liveManage(owner, "remove", { token }));
          });
      },
      controls,
    );
  }
  load();
}
async function readLive(token, key, message, clear, ticket) {
  const read = (seq, revision = -1) =>
    shareRPC(
      { token, seq, revision, ticket },
      null,
      ticket ? "guest_read" : true,
    );
  let current = "",
    loading = false,
    cache = new Map(),
    expiry,
    serial = 0;
  const hide = () => {
    serial++;
    current = "";
    cache.clear();
    clearTimeout(expiry);
    clear();
    message.textContent =
      "Доступ закрыт или нет связи. Проверяем автоматически.";
  };
  async function poll() {
    if (loading || document.hidden) return;
    loading = true;
    const job = serial;
    try {
      const head = await read(0);
      check(head && job === serial);
      const deadline =
        head.until === "infinity" ? Infinity : Date.parse(head.until);
      check(deadline > Date.now());
      clearTimeout(expiry);
      if (Number.isFinite(deadline))
        expiry = setTimeout(hide, deadline - Date.now());
      if (head.stamp === current) return;
      const size=ticket?indexSize(head.parts):-1;
      if(ticket && size<1){
        message.textContent="Ожидание каталога. Пациенту нужно синхронизировать обновлённое приложение. Повторим автоматически.";
        return;
      }
      const total=ticket?size:head.parts.length;
      const fresh = new Map(),
        groups = [];
      let next=0,done=0;
      const chunks=[];
      async function worker(){
       while(next<total){
        const i=next++,tag=head.parts[i];
        check(job === serial);
        let bytes = cache.get(tag);
        if (!bytes) {
          const part = await read(i + 1, head.rev);
          bytes = new Uint8Array(await openPart(key, token, tag, part.body));
        }
        check(job===serial);
        chunks[i]=bytes;
        fresh.set(tag,bytes);
        message.textContent=(ticket?"Загрузка записей · ":"Загружено · ")+(++done)+" / "+total;
       }
      }
      await Promise.all(Array.from({length:4},worker));
      for(const bytes of chunks){
        if (bytes[0]) groups.push([]);
        groups.at(-1).push(bytes.subarray(1));
      }
      const items = [];
      for (const group of groups) {
        const stream = new Blob(group)
          .stream()
          .pipeThrough(new DecompressionStream("gzip"));
        const list = await new Response(stream).json();
        for (const r of list) {
          if(ticket && (r.key.startsWith("photo:")||r.value.labDocument===true)){
            validateSharedMetadata(r.key,r.value);
            check(Number.isInteger(r.start)&&r.start>=0&&Number.isInteger(r.count)&&r.count>0&&
              size+1+r.start+r.count<=head.parts.length);
          }else validate(r.key, r.value);
          items.push(r);
        }
      }
      const latest = await read(0);
      check(
        latest?.stamp === head.stamp && job === serial && deadline > Date.now(),
      );
      cache = fresh;
      current = head.stamp;
      for (const url of labObjectUrls) URL.revokeObjectURL(url);
      labObjectUrls.clear();
      rows = items;
      ({ data, keys } = snapshot(rows));
      if(ticket){
        const records=new Map(items.map(r=>[r.key,r]));
        for(const doc of [...data.photo,...data.lab.filter(v=>v.labDocument===true)]){
          const r=records.get(keys.get(doc));
          sharedFiles.set(doc,async active=>{
            const valid=()=>active() && serial===job && current===head.stamp && Date.now()<deadline;
            const checkAccess=async()=>{
              check(valid());
              const now=await read(0);
              check(valid() && now?.stamp===head.stamp && now.rev===head.rev);
            };
            await checkAccess();
            const buffers=[];
            let pos=0;
            async function fetchChunk(){
              while(pos<r.count){
                check(valid());
                const n=pos++,i=size+1+r.start+n;
                const part=await read(i+1,head.rev);
                check(valid()&&part?.body);
                const bytes=new Uint8Array(await openPart(key,token,head.parts[i],part.body));
                check(bytes[0]===(n===0?1:0));
                buffers[n]=bytes.subarray(1);
              }
            }
            await Promise.all(Array.from({length:Math.min(4,r.count)},fetchChunk));
            const payload=await new Response(new Blob(buffers).stream().pipeThrough(new DecompressionStream("gzip"))).json();
            check(payload.length===1&&payload[0].key===r.key);
            const full=payload[0].value;
            validate(r.key,full);
            const {image,fileData,...meta}=full;
            check(JSON.stringify(meta)===JSON.stringify(r.value));
            await checkAccess();
            return full;
          });
        }
      }
      message.textContent =
        "Обновлено " +
        new Date(head.stamp).toLocaleString("ru") +
        " · доступ " +
        liveDate(head.until);
      if(tab==="chat" && main.querySelector(".chat-list")){
        if(!main.querySelector(".screen-title")&&!main.querySelector(".chat-back"))
          main.prepend(Object.assign(document.createElement("button"),{textContent:"‹ Журнал",className:"chat-back",onclick:()=>go("journal")}));
        return;
      }
      render();
    } catch {
      hide();
    } finally {
      loading = false;
    }
  }
  setInterval(poll, 15000);
  window.addEventListener("offline", hide);
  window.addEventListener("online", poll);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) poll();
  });
  await poll();
}
function sharePanel() {
  let section = el("article");
  el("h3", "Доступ по ссылке и QR-коду", section);
  if (local || !auth || expired) {
    el(
      "p",
      "Для создания и отзыва ссылок войдите в облачный профиль.",
      section,
    );
    return;
  }
  const owner = db;
  livePanel(owner, section);
  const snap = el("details", undefined, section);
  el("summary", "Разовая копия на 24 часа", snap);
  section = snap;
  el(
    "p",
    "Копия на 24 часа без входа. Все медицинские разделы, включая фото, заключения и бланки с возможными ФИО и ИИН. Без настроек и файлов из локальной папки. Новые данные не добавляются.",
    section,
  );
  el(
    "p",
    "Любой со ссылкой сможет читать и сохранять данные. Отзыв запрещает новые загрузки. Уже сохранённые копии останутся у получателя.",
    section,
  ).className = "note";
  const create = btn("Создать ссылку на 24 часа", make, section);
  const info = el("p", "", section);
  info.role = "status";
  const output = el("div", undefined, section),
    list = el("div", undefined, section);
  let current = "";
  async function load() {
    try {
      const links = await shareRPC({ action: "list" }, owner);
      list.replaceChildren();
      el("h4", "Активные ссылки · " + links.length + " из 3", list);
      for (const link of links) {
        const row = el("div", undefined, list);
        el(
          "p",
          "№ " +
            link.id.slice(0, 8) +
            " · до " +
            new Date(link.until).toLocaleString("ru"),
          row,
        );
        btn(
          "Отозвать ссылку",
          async () => {
            if (
              !confirm(
                "Закрыть доступ по ссылке № " + link.id.slice(0, 8) + "?",
              )
            )
              return;
            try {
              await shareRPC({ action: "revoke", token: link.id }, owner);
              if (current === link.id) output.replaceChildren();
              info.textContent = "Доступ отозван.";
              await load();
            } catch {
              info.textContent =
                "Не удалось подтвердить отзыв. Проверьте сеть и повторите.";
            }
          },
          row,
        );
      }
    } catch {
      list.textContent =
        "Не удалось загрузить список ссылок. Проверьте соединение.";
    }
  }
  async function make() {
    if (rows.some((r) => blocked(r) || r.op) || !navigator.onLine || working)
      return (info.textContent =
        "Дождитесь синхронизации и устраните конфликты.");
    if (
      !confirm(
        "Создать доступ без входа ко всей медицинской истории, включая фото и документы с персональными данными? Передайте ссылку только врачу.",
      )
    )
      return;
    const token = id();
    let started = false;
    create.disabled = true;
    dirty = true;
    info.textContent = "Шифрование копии…";
    try {
      const raw = crypto.getRandomValues(new Uint8Array(32)),
        key = await shareKey(raw, "encrypt");
      const source = JSON.stringify({
        at: new Date().toISOString(),
        items: rows
          .filter((r) => r.value)
          .map(({ key, value }) => ({ key, value })),
      });
      check(source.length <= 134217728);
      const buffer = await new Response(
        new Blob([source]).stream().pipeThrough(new CompressionStream("gzip")),
      ).arrayBuffer();
      const count = Math.ceil(buffer.byteLength / partSize);
      check(count > 0 && count < 256);
      for (let seq = 0; seq <= count; seq++) {
        check(section.isConnected && owner === db);
        const plain =
          seq === 0
            ? new TextEncoder().encode(String(count))
            : buffer.slice((seq - 1) * partSize, seq * partSize);
        info.textContent =
          "Загрузка зашифрованной копии · " + seq + " / " + count;
        await shareRPC(
          {
            action: "put",
            token,
            seq,
            payload: await sealPart(key, token, seq, plain),
          },
          owner,
        );
        started = true;
      }
      current = token;
      const link =
        "https://rman9ik.github.io/iga-health/?doctor=1#" +
        token +
        "." +
        hex(raw);
      output.replaceChildren();
      const input = field(
        output,
        "Ссылка № " + token.slice(0, 8),
        "text",
        link,
      );
      input.readOnly = true;
      btn(
        "Скопировать ссылку",
        async () => {
          try {
            await navigator.clipboard.writeText(link);
            info.textContent = "Ссылка скопирована.";
          } catch {
            input.select();
            info.textContent = "Скопируйте выделенную ссылку вручную.";
          }
        },
        output,
      );
      if (navigator.share)
        btn(
          "Поделиться…",
          () => navigator.share({ url: link }).catch(() => {}),
          output,
        );
      info.textContent =
        "Сохраните ссылку сейчас. После выхода ключ восстановить нельзя.";
    } catch {
      if (started)
        await shareRPC({ action: "revoke", token }, owner).catch(() => {});
      info.textContent =
        "Ссылка не создана. Проверьте соединение и лимит активных ссылок.";
    } finally {
      create.disabled = false;
      if (section.isConnected) {
        dirty = true;
        await load();
      }
    }
  }
  load();
}
async function readDoctor() {
  window.addEventListener("hashchange", () => location.reload());
  const fragment = location.hash.slice(1);
  if (doctorMode !== "guest")
    history.replaceState(null, "", location.pathname + "?doctor=" + doctorMode);
  const header = document.querySelector("header");
  header.replaceChildren();
  el("h1", "Медицинский дневник · только чтение", header);
  const message = el("p", "Проверка ссылки…", header);
  document.querySelector("footer").hidden = true;
  let timerId;
  function close() {
    clearInterval(timerId);
    for (const url of labObjectUrls) URL.revokeObjectURL(url);
    labObjectUrls.clear();
    data = keys = null;
    rows = [];
    main.replaceChildren();
    $("#nav").replaceChildren();
    message.textContent =
      "Нет доступа. Проверьте интернет и откройте исходную ссылку. Возможно, она отозвана или истекла.";
  }
  try {
    if (doctorMode === "guest") return guestLogin(fragment, message, close);
    check(/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(fragment));
    const [token, secret] = fragment.split(".");
    const key = await shareKey(
      Uint8Array.from(secret.match(/../g), (x) => parseInt(x, 16)),
      "decrypt",
    );
    if (doctorMode === "live")
      return await readLive(token, key, message, close);
    const head = await shareRPC({ token, seq: 0 });
    check(head);
    const count = Number(
      new TextDecoder().decode(await openPart(key, token, 0, head.body)),
    );
    check(Number.isInteger(count) && count > 0 && count < 256);
    const chunks = [];
    for (let seq = 1; seq <= count; seq++) {
      message.textContent = "Открытие копии · " + seq + " / " + count;
      const part = await shareRPC({ token, seq });
      chunks.push(await openPart(key, token, seq, part.body));
    }
    const stream = new Blob(chunks)
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    const result = await new Response(stream).json();
    for (const r of result.items) validate(r.key, r.value);
    rows = result.items;
    ({ data, keys } = snapshot(rows));
    message.textContent =
      "Копия на " +
      new Date(result.at).toLocaleString("ru") +
      " · доступ до " +
      new Date(head.until).toLocaleString("ru");
    render();
    timerId = setInterval(async () => {
      try {
        if (!(await shareRPC({ token, seq: 0 }))) close();
      } catch {
        close();
      }
    }, 60000);
  } catch {
    close();
  }
}
function insuranceSources(card, docs) {
  if (!docs?.length) return;
  const group = el("section", undefined, card);
  group.className = "insurance-files";
  el("h4", "Документы ДМС · " + docs.length, group);
  for (const d of docs) {
    const item = el("details", undefined, group);
    el("summary", d.title, item);
    const excel = d.name.endsWith(".xlsx");
    btn(
      "Скачать оригинал · " + (excel ? "Excel" : "Word"),
      () =>
        download(
          d.name,
          Uint8Array.from(atob(d.body), (c) => c.charCodeAt(0)),
          excel
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      item,
    );
    if (excel)
      el(
        "p",
        "Адреса и услуги из таблицы доступны во вкладке «Клиники».",
        item,
      );
    else for (const line of d.lines) el("p", line, item);
  }
}
async function encodeDirectory(info) {
  const data = new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(info)])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
  let raw = "";
  for (let i = 0; i < data.length; i += 16384)
    raw += String.fromCharCode(...data.subarray(i, i + 16384));
  return [{ kind: "directory-v1", content: btoa(raw) }];
}
async function unpackDirectory(state) {
  const info = [];
  for (const entry of state.info) {
    if (entry.kind !== "directory-v1") {
      info.push(entry);
      continue;
    }
    const bytes = Uint8Array.from(atob(entry.content), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    info.push(...(await new Response(stream).json()));
  }
  return { ...state, info };
}
async function checkDirectory(items) {
  check(Array.isArray(items) && items.length > 0 && items.length < 5000);
  for (const row of items) {
    check(
      ["ДМС", "Клиники", "Врачи"].includes(row.kind) &&
        !!row[privateFields[row.kind][0]],
    );
    for (const [name, val] of Object.entries(row)) {
      if (name === "documents") {
        check(row.kind === "ДМС" && Array.isArray(val));
        for (const doc of val) {
          check(
            /^[^/\\]+\.(docx|xlsx)$/.test(doc.name) &&
              typeof doc.title === "string" &&
              Array.isArray(doc.lines) &&
              doc.lines.every((x) => typeof x === "string"),
          );
          const bytes = Uint8Array.from(atob(doc.body), (c) => c.charCodeAt(0));
          check(
            bytes[0] === 80 &&
              bytes[1] === 75 &&
              (await sha(bytes)) === doc.sha,
          );
        }
      } else
        check(
          typeof val === "string" &&
            (name === "kind" ||
              (row.kind === "Врачи" && name === "visitLinks") ||
              privateFields[row.kind].includes(name)),
        );
    }
  }
}

const privateFields = {
  Профиль: [
    "ФИО",
    "Дата рождения",
    "Пол",
    "Телефон",
    "Адрес",
    "Группа крови",
    "Аллергии",
    "Контакт для экстренной связи",
    "Телефон близкого",
    "Примечания",
  ],
  ДМС: [
    "Страховая компания",
    "Номер карты",
    "Номер договора",
    "Страхователь",
    "Номер полиса",
    "Начало действия",
    "Окончание действия",
    "Телефон страховой",
    "Координатор",
    "Часы работы координатора",
    "Ассистанс",
    "Алматы · круглосуточно",
    "Астана · круглосуточно",
    "Регионы РК",
    "Программа",
    "Лимиты и франшиза",
    "Условия и покрытие",
    "Исключения",
    "Как согласовать лечение",
    "Примечания",
  ],
  Клиники: [
    "Название клиники",
    "Регион",
    "Источник",
    "Адрес",
    "Телефон",
    "Электронная почта",
    "Часы работы",
    "Условия ДМС",
    "Примечания",
  ],
  Врачи: [
    "ФИО врача",
    "Специальность",
    "Название клиники",
    "Адрес",
    "Телефон",
    "Электронная почта",
    "Часы приёма",
    "Примечания",
  ],
};
const privateRPC = (owner, section, act = "get", values = {}) =>
  shareRPC({ act, p: { section, ...values } }, owner, "private_manage");
function historyRows() {
  const conflicts = new Set(rows.filter(blocked).map((r) => r.key));
  return new Map(
    data.lab
      .filter(
        (x) =>
          keys.has(x) &&
          !conflicts.has(keys.get(x)) &&
          (x.labDocument || x["Обследование / врач"]),
      )
      .map((x) => [keys.get(x), x]),
  );
}
function visitLinks(row) {
  return new Set(
    String(row.visitLinks || "")
      .split("\n")
      .filter(Boolean),
  );
}
function doctorTimeline(card, row, save) {
  const panel = el("details", undefined, card);
  panel.className = "doctor-timeline";
  const ids = visitLinks(row);
  for (const [id, item] of historyRows())
    if (item.consultDoctor && item.consultDoctor === row["ФИО врача"]) ids.add(id);
  el("summary", "История консультаций и назначений · " + ids.size, panel);
  const body = el("div", undefined, panel);
  panel.ontoggle = () => {
    body.replaceChildren();
    if (!panel.open) return;
    const all = historyRows(),
      items = [...ids]
        .map((k) => all.get(k))
        .filter(Boolean)
        .sort((a, b) => String(b.Дата).localeCompare(String(a.Дата)));
    const title = (x) => x.Название || x["Обследование / врач"];
    const files = new Map(),
      shown = new Set();
    for (const x of items)
      if (!x.labDocument) {
        const { linked, links } = reportSources(x);
        const related = [
          ...linked,
          ...availableLabRows("therapyNote").filter((n) =>
            links.has(keys.get(n)),
          ),
        ];
        files.set(x, related);
        related.forEach((v) => shown.add(v));
      }
    const meds = availableLabRows("therapySource");
    if (!ids.size)
      el("p", "Выберите записи из обследований или документы.", body);
    if (items.length < ids.size)
      el(
        "p",
        "Часть записей недоступна. Проверьте синхронизацию и конфликты.",
        body,
      );
    let date = "";
    for (const x of items) {
      if (shown.has(x) && (x.labDocument || x.therapyNote)) continue;
      if (date !== x.Дата) {
        date = x.Дата;
        el("h4", shortDate(date), body);
      }
      const box = el("section", undefined, body);
      const related = files.get(x) || [];
      const sources = [x, ...related];
      if (!x.labDocument) el("strong", title(x), box);
      if (x.consultDoctor && x.phoneDigest && !doctor)
        btn("Оригинал с iPhone", () => showLabSources(x, [], true), box);
      for (const source of sources) {
        if (source.labDocument) continue;
        if (source !== x) el("strong", title(source), box);
        for (const name of ["Результат / статус", "Источник / рекомендации"]) {
          if (source[name]) {
            el("small", name, box);
            el("p", source[name], box);
          }
        }
      }
      const linkedMeds = meds.filter((m) =>
        sources.some((v) =>
          String(m.sources || "")
            .split("\n")
            .includes(keys.get(v)),
        ),
      );
      if (linkedMeds.length) {
        const d = el("details", undefined, box);
        el("summary", "Препараты в источниках · " + linkedMeds.length, d);
        el(
          "small",
          "Включены упоминания и уточнения. Автор назначения указан в основании.",
          d,
        );
        for (const m of linkedMeds) {
          el("strong", m.title, d);
          for (const t of [m.origin, m.update, m.comment]) if (t) el("p", t, d);
        }
      }
      const docs = sources.filter((v) => v.labDocument);
      for (const doc of docs)
        btn(
          "Открыть " +
            (doc.fileMime === "application/pdf" ? "PDF" : "фото") +
            " · " +
            title(doc),
          () => showLabDocument(doc),
          box,
        );
      if (!docs.length) {
        el("small", "Оригинал не прикреплён", box);
        if (!x.therapyNote)
          btn("Прикрепить документ", () => showLabSources(x, [], true), box);
      }
    }
    btn(
      "Выбрать записи и документы",
      () => {
        const dialog = labDialog("История · " + row["ФИО врача"]);
        const query = field(dialog, "Поиск по дате или названию", "search");
        const selected = new Set(ids);
        const list = el("div", undefined, dialog);
        list.className = "visit-select";
        const options = [...all].sort(
          (a, b) =>
            Number(ids.has(b[0])) - Number(ids.has(a[0])) ||
            String(b[1].Дата).localeCompare(String(a[1].Дата)),
        );
        for (const [id, x] of options) {
          const label = el("label", undefined, list);
          const input = el("input", undefined, label);
          input.type = "checkbox";
          input.checked = selected.has(id);
          input.onchange = () =>
            input.checked ? selected.add(id) : selected.delete(id);
          el(
            "span",
            shortDate(x.Дата) +
              " · " +
              (x.labDocument ? "Документ" : "Запись") +
              " · " +
              title(x),
            label,
          );
        }
        query.oninput = () => {
          for (const l of list.children)
            l.hidden = !l.textContent
              .toLowerCase()
              .includes(query.value.trim().toLowerCase());
        };
        const commit = btn(
          "Сохранить связи",
          async () => {
            commit.disabled = true;
            try {
              await save([...selected].join("\n"));
              dialog.close();
            } catch {
              commit.disabled = false;
              el(
                "p",
                "Не удалось сохранить связи. Откройте раздел заново.",
                dialog,
              );
            }
          },
          dialog,
        );
      },
      body,
    );
  };
}
function privatePage(profile = false) {
  if (local || expired || !auth) {
    note("Для доступа к личным данным войдите в облачный профиль.");
    return;
  }
  const owner = db,
    section = profile ? "profile" : "directory";
  const content = el("div");
  content.className = "directory";
  if (profile) {
    el("p", email);
    passwordPanel(owner);
  }
  let directoryState = !profile && restoring?.directory;
  let state,
    kind = profile ? "Профиль" : directoryState?.kind || "ДМС",
    query = directoryState?.query || "";
  async function load() {
    content.replaceChildren();
    el("p", "Загрузка…", content);
    try {
      state = await unpackDirectory(await privateRPC(owner, section));
      show();
    } catch {
      content.replaceChildren();
      el("p", "Не удалось загрузить данные. Проверьте соединение.", content);
      btn("Повторить", load, content);
    }
  }
  async function saveDirectory(info) {
    const payload = profile ? info : await encodeDirectory(info);
    const result = await privateRPC(owner, section, "save", {
      rev: state.rev,
      info: payload,
    });
    const restored = await unpackDirectory(result);
    check(same(info, restored.info));
    state = restored;
    show();
  }
  function importer() {
    const panel = el("details", undefined, content);
    el("summary", "Импорт справочника ДМС", panel);
    const input = field(panel, "Пакет справочника", "file");
    input.accept = ".json";
    const review = el("div", undefined, panel);
    input.onchange = async () => {
      review.replaceChildren();
      try {
        const file = input.files[0];
        if (!file) return;
        check(file.size < 4000000);
        const incoming = JSON.parse(await file.text());
        if (incoming?.type === "doctor-links-v1") {
          const all = historyRows();
          let added = 0,
            changed = 0,
            missing = 0;
          const info = state.info.slice();
          for (const entry of incoming.entries) {
            const matches = info.filter(
              (x) =>
                x.kind === "Врачи" &&
                x["ФИО врача"] === entry.name &&
                x["Название клиники"] === entry.clinic,
            );
            check(matches.length === 1 && Array.isArray(entry.keys));
            const record = matches[0],
              ids = visitLinks(record),
              before = ids.size;
            for (const k of entry.keys) {
              if (all.has(k)) ids.add(k);
              else missing++;
            }
            if (ids.size > before) {
              added += ids.size - before;
              changed++;
              info[info.indexOf(record)] = {
                ...record,
                visitLinks: [...ids].join("\n"),
              };
              el("small", entry.name + " · +" + (ids.size - before), review);
            }
          }
          await checkDirectory(info.filter((r) => r.kind !== "intake-v1"));
          el(
            "p",
            "Врачей · " +
              changed +
              " · новых связей · " +
              added +
              " · недоступно · " +
              missing,
            review,
          );
          if (added)
            btn(
              "Добавить связи с историей",
              async () => {
                content.inert = true;
                try {
                  kind = "Врачи";
                  query = "";
                  await saveDirectory(info);
                } catch {
                  kind = "ДМС";
                  review.textContent =
                    "Не удалось подтвердить сохранение. Откройте раздел заново.";
                } finally {
                  content.inert = false;
                }
              },
              review,
            );
          return;
        }
        await checkDirectory(incoming);
        const identity = (r) =>
          JSON.stringify([
            r.kind,
            r[privateFields[r.kind][0]],
            r.Регион,
            r.Адрес,
            r["Номер договора"],
            r["Номер полиса"],
          ]).toLowerCase();
        const seen = new Set(
          state.info.filter((r) => r.kind !== "intake-v1").map(identity),
        );
        const additions = incoming.filter((r) => {
          const k = identity(r);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        const info = [...state.info, ...additions];
        const packed = await encodeDirectory(info);
        check(packed[0].content.length < 520000);
        el(
          "p",
          "Новых карточек · " +
            additions.length +
            " · документов · " +
            additions.reduce((n, x) => n + (x.documents?.length || 0), 0) +
            " · пропущено совпадений · " +
            (incoming.length - additions.length),
          review,
        );
        el(
          "small",
          "Только для владельца. Существующие карточки сохранятся.",
          review,
        );
        if (additions.length)
          btn(
            "Добавить в личный справочник",
            async () => {
              content.inert = true;
              try {
                await saveDirectory(info);
              } catch {
                review.textContent =
                  "Не удалось подтвердить сохранение. Загрузите раздел заново.";
              } finally {
                content.inert = false;
              }
            },
            review,
          );
      } catch {
        review.textContent =
          "Проверьте формат пакета, размер и целостность файлов.";
      }
    };
  }
  function clinics() {
    return [
      ...new Set(
        [
          ...state.info.map((x) => x["Название клиники"]),
          ...availableLabRows("labDocument").map((x) => x["Организация"]),
        ].filter(Boolean),
      ),
    ].sort();
  }
  function show() {
    if (!content.isConnected) return;
    dirty = false;
    content.replaceChildren();
    let city, direct;
    if (!profile) {
      const bar = el("div", undefined, content);
      bar.className = "directory-tabs";
      for (const label of ["ДМС", "Клиники", "Врачи"]) {
        const button = btn(
          label,
          () => {
            kind = label;
            query = "";
            show();
          },
          bar,
        );
        button.setAttribute("aria-pressed", String(label === kind));
      }
      if (kind === "Клиники") {
        city = el("select", undefined, content);
        city.setAttribute("aria-label", "Регион");
        city.add(new Option("Все регионы", ""));
        for (const name of [
          ...new Set(
            state.info
              .filter((r) => r.kind === kind)
              .map((r) => r.Регион)
              .filter(Boolean),
          ),
        ].sort((a, b) => a.localeCompare(b, "ru")))
          city.add(new Option(name, name));
        direct = field(content, "Только прямой доступ", "checkbox");
        if(directoryState){
          city.value=directoryState.city || "";
          direct.checked=!!directoryState.direct;
        }
        city.onchange = direct.onchange = () => {
          dirty = false;
          draw();
        };
      }
      const search = field(content, "Поиск", "search", query);
      content.getViewFilters=()=>({kind,query,city:city?.value,direct:direct?.checked});
      directoryState=null;
      search.placeholder = "Название, адрес, врач или телефон";
      search.oninput = () => {
        query = search.value;
        dirty = false;
        draw();
      };
      btn(
        {
          ДМС: "Добавить полис",
          Клиники: "Добавить клинику",
          Врачи: "Добавить врача",
        }[kind],
        () => edit(),
        content,
      ).className = "primary";
    }
    const list = el("div", undefined, content);
    if (kind === "ДМС") importer();
    function draw() {
      list.replaceChildren();
      const words = query.toLowerCase().trim().split(/\s+/);
      const filtered = state.info.filter((r) => {
        if (
          r.kind !== kind ||
          (city?.value && city.value !== r.Регион) ||
          (direct?.checked && !r["Условия ДМС"]?.includes("прямого доступа"))
        )
          return false;
        const text = privateFields[kind]
          .map((k) => r[k])
          .join(" ")
          .toLowerCase();
        return words.every(
          (w) =>
            text.includes(w) ||
            (/^\d{4,}$/.test(w) &&
              String(r.Телефон || "")
                .replace(/\D/g, "")
                .includes(w)),
        );
      });
      if (kind === "Клиники") el("p", "Найдено · " + filtered.length, list);
      if (!filtered.length) {
        if (profile)
          btn("Заполнить профиль", () => edit(), list).className = "primary";
        else
          el("p", query ? "Совпадений нет" : "Здесь пока нет записей.", list);
      }
      let cursor = 0;
      function more() {
        for (const r of filtered.slice(cursor, cursor + 20)) {
          const card = el("article", undefined, list);
          for (const [i, name] of privateFields[kind].entries()) {
            const val = r[name];
            if (!val) continue;
            if (!i) {
              el("h3", val, card);
              if (r.kind === "ДМС") insuranceSources(card, r.documents);
              continue;
            }
            const line = el("div", undefined, card);
            el("small", name, line);
            if (
              /Телефон|Координатор|круглосуточно|Регионы РК/.test(name) &&
              val.split("\n").every((s) => /^\+?[0-9 ()-]{3,30}$/.test(s))
            ) {
              for (const phone of val.split("\n"))
                el("a", phone, line).href =
                  "tel:" + phone.replace(/[^+0-9]/g, "");
            } else if (
              name === "Электронная почта" &&
              /^[^\s?]+@[^\s?]+$/.test(val)
            ) {
              el("a", val, line).href =
                "mailto:" + encodeURIComponent(val).replace("%40", "@");
            } else
              el(
                "span",
                /^\d{4}-\d\d-\d\d$/.test(val) ? shortDate(val) : val,
                line,
              );
          }
          if (kind === "Врачи")
            doctorTimeline(card, r, (visitLinks) =>
              saveDirectory(
                state.info.map((x) => (x === r ? { ...r, visitLinks } : x)),
              ),
            );
          btn(
            profile ? "Изменить профиль" : "Редактировать",
            () => edit(r),
            card,
          );
        }
        cursor += 20;
        if (cursor < filtered.length) {
          const button = btn(
            "Показать ещё · " + (filtered.length - cursor),
            () => {
              button.remove();
              more();
            },
            list,
          );
        }
      }
      more();
      if (kind === "Клиники" && !city?.value && !direct?.checked) {
        const known = clinics().filter(
          (c) =>
            !state.info.some(
              (x) => x.kind === "Клиники" && x["Название клиники"] === c,
            ) && c.toLowerCase().includes(query.toLowerCase()),
        );
        if (known.length) {
          el("h3", "Организации из документов и карточек врачей", list);
          el(
            "small",
            "Нажмите, чтобы заполнить карточку. Покрытие по ДМС проверяйте по полису.",
            list,
          );
          for (const c of known) btn(c, () => edit(null, c), list);
        }
      }
    }
    draw();
  }
  function edit(old, clinic = "") {
    dirty = true;
    content.replaceChildren();
    const form = el("form", undefined, content),
      inputs = {};
    const names = el("datalist", undefined, form);
    names.id = "clinic-names";
    for (const c of clinics()) el("option", c, names).value = c;
    for (const [i, name] of privateFields[kind].entries()) {
      const type = [
        "Дата рождения",
        "Начало действия",
        "Окончание действия",
      ].includes(name)
        ? "date"
        : ["Телефон", "Регионы РК"].includes(name)
          ? "textarea"
          : name.includes("Телефон")
            ? "tel"
            : name === "Электронная почта"
              ? "email"
              : /Условия|Исключения|Примечания|согласовать|Лимиты|Аллергии/.test(
                    name,
                  )
                ? "textarea"
                : "text";
      const input = field(
        form,
        name,
        type,
        old?.[name] ?? (name === "Название клиники" ? clinic : ""),
        !i,
      );
      input.maxLength = type === "textarea" ? 5000 : 300;
      if (name === "Название клиники") input.setAttribute("list", names.id);
      if (name === "Дата рождения") input.max = today();
      inputs[name] = input;
    }
    const save = el(
      "button",
      profile ? "Сохранить профиль" : "Сохранить карточку",
      form,
    );
    save.type = "submit";
    save.className = "primary";
    cancelForm(form, show);
    const error = el("p", "", content);
    error.role = "alert";
    async function write(info) {
      content.inert = true;
      try {
        await saveDirectory(info);
      } catch {
        error.textContent =
          "Не сохранено. Проверьте сеть. Если данные изменены на другом устройстве, откройте раздел заново.";
      } finally {
        content.inert = false;
      }
    }
    if (old && !profile)
      btn(
        "Удалить карточку",
        () => {
          if (confirm("Удалить эту карточку из справочника?"))
            write(state.info.filter((x) => x !== old));
        },
        content,
      );
    form.onsubmit = (e) => {
      e.preventDefault();
      const row = { ...old, kind };
      for (const [name, input] of Object.entries(inputs))
        row[name] = input.value.trim();
      if (!row[privateFields[kind][0]]) return;
      if (
        row["Окончание действия"] &&
        row["Начало действия"] > row["Окончание действия"]
      )
        return (error.textContent = "Проверьте даты действия полиса.");
      write(
        old
          ? state.info.map((x) => (x === old ? row : x))
          : [row, ...state.info],
      );
    };
  }
  load();
}
function passwordPair(form, guest) {
  const a = field(
      form,
      guest ? "Пароль гостя" : "Новый пароль",
      "password",
      "",
      true,
    ),
    b = field(form, "Повторите пароль", "password", "", true);
  for (const f of [a, b]) {
    f.minLength = 12;
    f.autocomplete = "new-password";
  }
  el("small", "Минимум 12 символов. Используйте отдельный пароль.", form);
  return () => {
    if (a.value !== b.value) throw Error("Пароли не совпадают.");
    if (guest && new TextEncoder().encode(a.value).length > 72)
      throw Error("Пароль гостя должен занимать не более 72 байт.");
    return a.value;
  };
}
function passwordPanel(owner) {
  const panel = el("details");
  el("summary", "Смена пароля", panel);
  const f = el("form", undefined, panel);
  const current = field(f, "Текущий пароль", "password", "", true);
  current.autocomplete = "current-password";
  const pair = passwordPair(f, false);
  const submit = el("button", "Сменить пароль", f);
  const status = el("p", "", panel);
  status.role = "status";
  f.onsubmit = async (e) => {
    e.preventDefault();
    let password;
    try {
      password = pair();
    } catch (err) {
      status.textContent = err.message;
      return;
    }
    if (password === current.value)
      return (status.textContent = "Выберите новый пароль.");
    submit.disabled = true;
    try {
      const verify = new AuthClient({
        url: project + "/auth/v1",
        headers: { apikey: publishable },
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: "iga-verify-" + id(),
      });
      const result = await verify.signInWithPassword({
        email,
        password: current.value,
      });
      if (result.error)
        return (status.textContent = "Проверьте текущий пароль и подключение.");
      try {
        check(
          result.data.user.id === owner.owner && owner === db && f.isConnected,
        );
        const { error } = await auth.updateUser({
          password,
          current_password: current.value,
        });
        check(!error);
        f.reset();
        dirty = false;
        status.textContent = "Пароль изменён.";
      } finally {
        await verify.signOut({ scope: "local" });
      }
    } catch {
      status.textContent =
        "Не удалось подтвердить смену пароля. Проверьте подключение и вход.";
    } finally {
      current.value = "";
      submit.disabled = false;
    }
  };
}
const guestManage = (owner, act, p = {}) =>
  shareRPC({ act, p }, owner, "guest_manage");
function guestPage() {
  if (local || expired || !auth) {
    note("Войдите в облачный профиль.");
    return;
  }
  const owner = db;
  note(
    "Логин guest. Только чтение медицинских разделов и документов, включая возможные ФИО и ИИН. Профиль, ДМС и контакты закрыты. Сеанс длится час. Новый вход завершает предыдущий.",
  );
  const box = el("article");
  const status = el("p", "Загрузка…");
  status.role = "status";
  async function load() {
    try {
      const account = await guestManage(owner, "get");
      if(account!==null)check(typeof account?.active==="boolean" && !!account.token);
      if (!box.isConnected) return;
      box.replaceChildren();
      status.textContent = "";
      el(
        "h3",
        !account
          ? "Создание учётной записи guest"
          : account.active
            ? "guest · доступ открыт"
            : "guest · доступ закрыт",
        box,
      );
      if (account) {
        const address =
          "https://rman9ik.github.io/iga-health/?doctor=guest#" + account.token;
        const input = field(box, "Адрес входа для гостя", "text", address);
        input.readOnly = true;
        btn(
          "Скопировать адрес входа",
          async () => {
            try {
              await navigator.clipboard.writeText(address);
              status.textContent =
                "Адрес скопирован. Передайте пароль отдельно.";
            } catch {
              input.select();
            }
          },
          box,
        );
        if (account.active) {
          el(
            "p",
            "Последнее обновление · " +
              new Date(account.stamp).toLocaleString("ru"),
            box,
          );
          btn(
            "Закрыть гостевой доступ",
            () =>
              revoke("off",account.token),
            box,
          );
        } else
          btn(
            "Открыть гостевой доступ",
            () => {
              if (!verified || rows.some((r) => blocked(r) || r.op))
                return (status.textContent =
                  "Дождитесь синхронизации без конфликтов.");
              if (
                confirm(
                  "Разрешить гостю читать все медицинские записи, включая новые, фото и документы до отключения доступа?",
                )
              )
                run(async () => {
                  await publishLive(
                    owner,
                    account,
                    0,
                    (s) => (status.textContent = s),
                    guestManage,
                  );
                  return true;
                });
            },
            box,
          ).className = "primary";
      }
      const panel = el("details", undefined, box);
      panel.open = !account;
      el(
        "summary",
        account ? "Изменить пароль гостя" : "Задать пароль гостя",
        panel,
      );
      const form = el("form", undefined, panel);
      const login = field(form, "Логин", "text", "guest");
      login.readOnly = true;
      login.autocomplete = "username";
      const pair = passwordPair(form, true);
      el("button", account ? "Сохранить пароль гостя" : "Создать guest", form);
      form.onsubmit = (e) => {
        e.preventDefault();
        let password;
        try {
          password = pair();
        } catch (err) {
          status.textContent = err.message;
          return;
        }
        if (
          account &&
          account.active &&
          !confirm("Сменить пароль и завершить текущий сеанс гостя?")
        )
          return;
        run(
          () =>
            guestManage(
              owner,
              account ? "password" : "create",
              account
                ? { token: account.token, password }
                : {
                    secret: hex(crypto.getRandomValues(new Uint8Array(32))),
                    password,
                  },
            ),
          account
            ? "Пароль гостя изменён."
            : "Учётная запись создана. Доступ пока закрыт.",
        );
      };
      if (account)
        btn(
          "Удалить учётную запись guest",
          () => {
            if (
              confirm(
                "Закрыть доступ и удалить учётную запись guest? Сам дневник сохранится.",
              )
            )
              revoke("remove",account.token);
          },
          box,
        );
      return account;
    } catch {
      status.textContent = "Не удалось проверить гостевой доступ.";
      box.replaceChildren();
      btn("Повторить", load, box);
    }
  }
  async function revoke(action,token){
    if(box.inert)return;
    box.inert=true;
    dirty=true;
    status.textContent="Проверяю состояние доступа…";
    let failure;
    try{
      const before=await guestManage(owner,"get");
      if(before?.token===token && (action==="remove"||before.active)){
        try{await guestManage(owner,action,{token,epoch:before.epoch})}
        catch(error){failure=error}
      }
      if(!box.isConnected)return;
      const after=await load();
      if(status.textContent)return;
      if(after===null)status.textContent="Учётная запись guest удалена.";
      else if(after.token!==token)status.textContent="Учётная запись изменилась. Проверьте её ещё раз.";
      else if(!after.active && action==="off")status.textContent="Гостевой доступ закрыт.";
      else status.textContent=(after.active?"Доступ остаётся открытым.":"Доступ закрыт, но учётная запись осталась.")+
        (failure?.rpcCode?" Код сервера "+failure.rpcCode+".":"")+" Повторите попытку.";
    }catch{
      status.textContent="Состояние доступа не подтверждено. Проверьте подключение и повторите проверку.";
      btn("Проверить доступ",load,box);
    }finally{box.inert=false;dirty=false}
  }
  async function run(fn, success = "") {
    box.inert = true;
    dirty = true;
    try {
      check(await fn());
      await load();
      if (success && !status.textContent) status.textContent = success;
    } catch {
      status.textContent =
        "Не удалось подтвердить изменение. Проверьте подключение и заново откройте раздел.";
    } finally {
      box.inert = false;
      dirty = false;
    }
  }
  load();
}
function guestLogin(token, message, clear) {
  check(/^[a-f0-9-]{36}$/.test(token));
  message.textContent = "Вход для гостя";
  const form = el("form"),
    user = field(form, "Логин", "text", "guest", true),
    pass = field(form, "Пароль", "password", "", true);
  user.autocomplete = "username";
  pass.autocomplete = "current-password";
  const enter = el("button", "Войти", form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    enter.disabled = true;
    try {
      const result = await shareRPC(
        { token, login: user.value, password: pass.value },
        null,
        "guest_login",
      );
      check(result?.ticket && result.secret);
      const key = await shareKey(fromHex(result.secret), "decrypt");
      form.remove();
      const header = document.querySelector("header");
      btn(
        "Выйти из гостевого режима",
        async () => {
          clear();
          message.textContent = "Выход…";
          try {
            await shareRPC(
              { token, ticket: result.ticket },
              null,
              "guest_logout",
            );
          } finally {
            location.reload();
          }
        },
        header,
      );
      chatSession={link:token,ticket:result.ticket};
      const quick=btn("Переписка",openGuestChat,header);
      el("span","",quick).dataset.mailCount="";
      countMail();
      if(pendingReminder==="chat"){pendingReminder=null;openGuestChat()}
      await readLive(token, key, message, clear, result.ticket);
    } catch {
      message.textContent =
        "Вход не выполнен. Проверьте пароль и доступ. После пяти ошибок подождите 15 минут.";
    } finally {
      pass.value = "";
      enter.disabled = false;
    }
  };
}
function pushPanel(){
 const panel=el("details"),title=el("summary","Уведомления",panel)
 let initialized=false
 panel.ontoggle=async()=>{
 if(!panel.open||initialized)return
 initialized=true
 if(navigator.clearAppBadge)btn("Отметить все прочитанными",async()=>{
   navigator.serviceWorker.controller?.postMessage("iga-read-all")
   await navigator.clearAppBadge()
 },panel)
 const msg=el("p","Проверяю подписку…",panel)
 if(!("PushManager" in window)||!("Notification" in window)||!("serviceWorker" in navigator)){
 msg.textContent="На iPhone откройте приложение с экрана «Домой» (iOS 16.4 и новее).";return}
 let reg,sub,state
 const owner=db.owner
 async function rpc(op,opts={}){
 const session=(await auth.getSession()).data.session
 if(!session||session.user.id!==owner||db?.owner!==owner)throw Error()
 const res=await fetch(project+"/rest/v1/rpc/iga_push",{method:"POST",headers:{apikey:publishable,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify({op,sub:sub?.toJSON()||{},opts}),signal:AbortSignal.timeout(12000)})
 if(!res.ok)throw Error()
 return res.json()
 }
 try{
 reg=await navigator.serviceWorker.getRegistration()
 if(!reg?.active)throw Error()
 sub=await reg.pushManager.getSubscription()
 state=await rpc("status")
 if(!state.key)throw Error()
 }catch{msg.textContent="Сервис недоступен. Проверьте интернет и откройте настройки заново.";return}
 const fields={}
 const monitorLabel=el("label",undefined,panel)
 fields.monitor=el("input",undefined,monitorLabel)
 fields.monitor.type="checkbox"
 fields.monitor.checked=state.options?state.options.monitor===true:true
 const routine=dailyRoutine(today())
 const planned=availableLabRows("dailyRoutine").some(x=>x.Дата<=today())
 monitorLabel.append(planned?" Мониторинг и режим по расписанию":" Ежедневный контроль самочувствия")
 const monitorTime=field(panel,"Время контроля · Алматы","time",state.options?.monitorTime||"09:00",true)
 if(planned){
   monitorTime.parentElement.hidden=true
   el("small",routine.map(x=>x.time).join(" · ")||"Сегодня событий нет",panel)
 }
 for(const [id,label] of Object.entries({med:"Лекарства по расписанию",repeat:"Повтор через 15 и 30 минут без отметки",exam:"Обследования за 3 дня и за день в 09:00",stock:"Запас лекарств за 7 дней до окончания",docs:"Результаты обработки документов с iPhone"})){
 const l=el("label",undefined,panel),input=fields[id]=el("input",undefined,l)
 input.type="checkbox";input.checked=state.options?state.options[id]===true:id!=="repeat";input.style.width="auto";l.append(" "+label)
 }
 el("p","По времени Алматы и последним данным в облаке. Уведомления могут задержаться. Названия препаратов скрыты.",panel)
 const pair=btn("Тест отметок на сегодня",async()=>{
   if(Notification.permission!=="granted"){msg.textContent="Сначала включите уведомления.";return}
   pair.disabled=true
   try{
     const mask=await reminderTestMessage(reg.active,{type:"iga-test-pair"})
     if(!mask)throw Error()
     localStorage.setItem("iga-demo-pair",String(mask))
     go("today")
     window.scrollTo(0,0)
   }catch{msg.textContent="Не удалось показать тест. Проверьте разрешения и обновите приложение."}
   finally{pair.disabled=false}
 },panel)
 btn("Проверить два быстрых уведомления",async()=>{
   if(Notification.permission!=="granted"){msg.textContent="Сначала включите уведомления на этом устройстве.";return}
   const checks=await Promise.allSettled(["med","monitor"].map(kind=>reg.showNotification("IgA · Тест · "+(kind==="med"?"Лекарства":"Мониторинг"),{
     body:"Нажмите для проверки без сохранения в дневник.",data:{route:"demo-"+kind},tag:"demo-"+kind
   })))
   msg.textContent="Показано на этом устройстве · "+checks.filter(x=>x.status==="fulfilled").length+" из 2"
 },panel)
 const save=btn("",()=>run("save"),panel),test=btn("Проверить",()=>run("test"),panel),off=btn("Отключить",()=>run("off"),panel)
 function draw(){
 const on=!!state.options
 save.textContent=on?"Сохранить":"Включить уведомления"
 test.hidden=!on;off.hidden=!sub
 msg.textContent=on?"Включены на этом устройстве":"Выключены на этом устройстве"
 }
 draw()
 async function run(op){
 save.disabled=test.disabled=off.disabled=true
 try{
 if(op==="save"){
 if(await Notification.requestPermission()!=="granted")throw Error()
 sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:state.key})
 }
 const opts=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.checked]))
 opts.repeat=opts.repeat&&opts.med
 opts.monitorTime=monitorTime.value||"09:00"
 state=await rpc(op,opts)
 if(op==="save"||op==="off"){
 const key="iga-monitor-"+owner
 if(state.options?.monitor)localStorage.setItem(key,state.options.monitorTime)
 else localStorage.removeItem(key)
 }
 if(op==="off"){await sub.unsubscribe();sub=null}
 draw()
 if(op==="test")msg.textContent="Запрос отправлен. Проверьте уведомления на этом устройстве."
 }catch{msg.textContent=Notification.permission==="denied"?"Разрешите уведомления IgA в настройках устройства.":"Не удалось выполнить действие. Повторите через 30 секунд."}
 finally{save.disabled=test.disabled=off.disabled=false}
 }
 }
}

function settings() {
  const online=!local&&!expired&&auth
  el("h3","Мой дневник")
  if(!doctor)iqSettings()
  cards([
    ["profile", "Личные данные и смена пароля"],
    ...(online?[["reminders","Настроить напоминания на этом устройстве"]]:[]),
    ["orders", "Лекарства, дозировки и курсы"],
  ]);
  if(online){
    el("h3","Кто может читать дневник")
    cards([["sharing","Ссылка и QR-код для врача"],["guest","Вход по паролю только для чтения"]])
  }
  el("h3","Данные и резервные копии")
  cards([
    ["account", "Синхронизация и расхождения"],
    ["export", "Сохранить или восстановить данные"],
    ...(online?[["inbox","Обработка документов и расходы"]]:[]),
  ]);
}
function render() {
  if (doctor ? !data : !db) return;
  updateAgenda=null
  dirty = false;
  if (!doctor) document.querySelector("#refresh").hidden = true;
  main.replaceChildren();
  let nav = document.querySelector("#nav");
  nav.replaceChildren();
  Object.entries(tabs).forEach(([k, v]) => {
    if (doctor && k === "settings") return;
    const b = btn(v, () => go(k,undefined,true), nav);
    b.dataset.screen = k;
    if(k==="journal"&&(chatSession||(!local&&!doctor))){
      el("span",chatCount?" · "+chatCount:"",b).dataset.mailCount="";
    }
    if (k === (parents[tab] ?? tab)) {
      b.className = "active";
      b.setAttribute("aria-current", "page");
    }
  });
  if (parents[tab])
    btn("‹ " + screens[parents[tab]], () => go(parents[tab],undefined,true)).className =
      "back";
  const heading = el("h2", screens[tab]);
  heading.className = "screen-title";
  if (tab === "today" && !doctor && !local && auth && !expired) {
    const top = el("div");
    top.className = "today-heading";
    top.append(heading);
    btn("QR-код для врача", quickDoctor, top).className = "primary";
  }
  if (tab !== "med") {
    if (day === calendarDay) day = today();
    calendarDay = today();
  }
  if(["today","med","stock","therapy"].includes(tab))for (const p of plans()) {
    if (!p.issue && p.first && p.m.enabled && p.buy <= today())
      note(
        p.m.name +
          " · пора приобрести следующую упаковку. Остаток — " +
          p.left +
          " шт.",
      );
    if (!p.issue && p.review === today())
      note(p.m.name + " · сегодня контроль — " + p.m.reviewName);
  }
  ({
    reminders:()=>{if(!doctor&&!local&&!expired&&auth){pushPanel();main.querySelector("details").open=true}},
    sharing:()=>{if(!doctor)sharePanel()},
    inbox: inboxPage,
    directory: () => privatePage(false),
    profile: () => privatePage(true),
    guest: guestPage,
    chat:chatPage,
    iqos:()=>iqosCard(true),
    today: overview,
    med,
    journal,
    settings,
    orders,
    history: intakeHistory,
    therapy: therapyPlan,
    health,
    lab,
    stock,
    photo,
    export: exports,
    account,
  })[tab]();
  if(restoring){
    const view=restoring;
    restoring=null;
    restorePosition(view);
  }
}
const shortDate = (d) => d.split("-").reverse().join(".");
function prescriptionSources(card, group) {
  const links = availableLabRows("therapySource").filter(
    (row) =>
      typeof row.medIds === "string" &&
      group.some(
        (m) =>
          row.medIds.split("\n").includes(m.id) &&
          m.name.trim().toLowerCase() === row.title?.toLowerCase?.(),
      ),
  );
  for (const link of links) {
    const block = el("div", undefined, card);
    block.className = "prescription-source";
    el("strong", "Основание назначения", block);
    el("p", link.origin, block);
    if (link.update) el("p", link.update, block);
    if (link.comment) el("p", link.comment, block).className = "note";
    for (const key of String(link.sources || "")
      .split("\n")
      .filter(Boolean)) {
      const source = data.lab.find((x) => keys.get(x) === key);
      if (!source || rows.some((r) => r.key === key && blocked(r))) {
        el("small", "Источник недоступен. Проверьте синхронизацию.", block);
        continue;
      }
      if (source.labDocument) {
        btn(
          "Открыть · " + source["Название"],
          () => showLabDocument(source),
          block,
        );
      } else if (source["Обследование / врач"]) {
        const title = source["Обследование / врач"];
        btn(
          "Открыть запись · " + shortDate(source["Дата"]) + " · " + title,
          () => {
            const dialog = labDialog(title);
            el(
              "small",
              shortDate(source["Дата"]) +
                " · Запись дневника на дату консультации",
              dialog,
            );
            for (const field of [
              "Результат / статус",
              "Источник / рекомендации",
            ])
              if (source[field])
                el("p", source[field], dialog).style.whiteSpace = "pre-wrap";
          },
          block,
        );
      }
    }
  }
}
function therapyPlan() {
  const date = today();
  const past = [...historyRows().values()].filter(r => r.consultDoctor ||
    /план лечения на дату осмотра/i.test(r["Источник / рекомендации"] || ""))
    .sort((a,b) => b.Дата.localeCompare(a.Дата));
  if (past.length) {
    const box = el("details", "");
    el("summary", "Назначения из консультаций · история", box);
    for (const record of past) {
      const card = el("article", "", box);
      el("strong", shortDate(record.Дата) + " · " + record["Обследование / врач"], card);
      el("p", record["Результат / статус"], card);
      el("p", record["Источник / рекомендации"], card);
      reportButtons(record, card);
    }
  }
  const disputed = new Set(rows.filter(blocked).map((r) => r.key));
  const tracked = plans();
  const groups = new Map();
  const normalize = (name) =>
    name.trim().toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ");
  const orders = data.meds
    .filter((m) => !courseStatus(m, date))
    .sort((a, b) => a.time.localeCompare(b.time));
  for (const m of orders) {
    if (disputed.has("meds:" + m.id)) {
      note("Есть спорное назначение. Проверьте раздел «Облако».");
      continue;
    }
    const key = normalize(m.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  el(
    "p",
    shortDate(date) + " · Активных препаратов — " + groups.size,
  ).className = "muted";
  const week = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
  const grid = el("div");
  grid.className = "therapy-grid";
  for (const [key, group] of groups) {
    const card = el("details", undefined, grid);
    card.open = groups.size === 1;
    const summary = el("summary", undefined, card);
    el("strong", group[0].name, summary);
    prescriptionSources(card, group);
    for (const m of group) {
      const days = [...new Set(m.days)];
      const freq =
        days.length === 7
          ? "ежедневно"
          : days.map((d) => week[d]).join(", ") || "дни не указаны";
      el("span", [doseTime(m,date) || "В расписании нет", m.dose, freq].join(" · "), summary);
      if (m.startDate || m.endDate)
        el(
          "small",
          [
            m.startDate && "С " + shortDate(m.startDate),
            m.endDate && "по " + shortDate(m.endDate) + " включительно",
          ]
            .filter(Boolean)
            .join(" "),
          summary,
        );
      const ref = date + "|" + m.id;
      const status = disputed.has("logs:" + ref)
        ? "Конфликт отметок"
        : data.logs[ref]?.status ||
          (scheduled(m, date)&&doseTime(m,date) ? "Нет отметки" : "Сегодня не запланировано");
      el("p", (data.logs[ref]?.time||doseTime(m,date)||"—") + " · " + status, card);
      if (m.tracking !== "daily-unit" && m.source)
        el("small", "Источник · " + m.source, card);
      const dates = Object.keys(data.logs)
        .filter(
          (k) =>
            k.endsWith("|" + m.id) &&
            !disputed.has("logs:" + k) &&
            data.logs[k].status === "Принял" &&
            data.logs[k].date <= date,
        )
        .map((k) => data.logs[k].date)
        .sort();
      if (dates.length)
        el("p", "Последняя отметка приёма · " + shortDate(dates.at(-1)), card);
      const plan = tracked.find((p) => p.m === m);
      if (plan) planCard(plan, "med", card);
    }
    for (const pack of data.stock) {
      if (pack.medId || disputed.has(keys.get(pack))) continue;
      const form = pack["Препарат и форма"];
      if (typeof form !== "string" || !form) continue;
      const name = normalize(form.split(" — ")[0].split(" (")[0]);
      if (name !== key) continue;
      const left = pack["Остаток (шт.)"];
      el("p", "Аптечка · " + form, card);
      el(
        "small",
        left == null || left === ""
          ? "Остаток не указан"
          : "Внесённый остаток · " + left + " шт.",
        card,
      );
    }
  }
  for (const p of tracked)
    if (!p.m.startDate || (p.issue && disputed.has("meds:" + p.m.id)))
      planCard(p, "med");
}
function plans() {
  const current = today();
  return data.meds
    .filter((m) => m.tracking === "daily-unit")
    .map((m) => {
      const packs = data.stock.filter((x) => x.medId === m.id);
      const pack = packs[0];
      const conflict = rows.some(
        (r) =>
          blocked(r) &&
          (r.key === "meds:" + m.id ||
            (r.key.startsWith("logs:") && r.key.endsWith("|" + m.id)) ||
            (r.key.startsWith("stock:") &&
              [r.value, r.conflict?.value, ...(r.alternatives || [])].some(
                (x) => x?.medId === m.id,
              ))),
      );
      if (packs.length !== 1 || conflict)
        return {
          m,
          issue:
            "Проверьте связь с аптечкой и конфликты в разделе «Облако». Расчёт приостановлен.",
        };
      const p = dailyPlan(m, data.logs, pack, current);
      if (p.first !== m.startDate || (p.first && p.first < pack["Дата"]))
        return {
          m,
          issue:
            "Начало курса и отметки расходятся. Проверьте синхронизацию и историю приёма.",
        };
      const override =
        p.review &&
        data.lab.find(
          (r) =>
            r.labPlan && r.reviewFor === m.id && r.originalReview === p.review,
        );
      return {
        m,
        pack,
        ...p,
        override,
        review: override ? override.Срок : p.review,
      };
    });
}
function planCard(p, section, parent = main) {
  const { m, pack, first, left, total, review, last, buy } = p;
  const a = el("article", undefined, parent);
  if(section==="stock"&&pack)markDestination(a,pack)
  if (parent === main) el("strong", m.name, a);
  if (p.issue) {
    el("p", p.issue, a);
    return;
  }
  const current = today();
  if (section === "stock") {
    el("p", pack["Препарат и форма"], a);
    el(
      "p",
      "Приобретено " + shortDate(pack["Дата"]) + " · " + total + " шт.",
      a,
    );
    for (const k of ["Производитель", "Серия", "Срок годности", "Комментарий"])
      if (pack[k]) el("p", k + " — " + pack[k], a);
  }
  if (section === "med") {
    el("p", m.time + " · " + m.dose + " ежедневно", a);
    el("p", m.source, a);
    el("p", m.purpose, a);
    el("p", "Самоконтроль — " + m.monitor, a);
  }
  el("p", "Остаток — " + left + " из " + total + " шт.", a);
  if (!first) {
    el("p", "Приобретён · приём ещё не начат", a);
    el("p", m.beforeStart, a).className = "note";
    el(
      "p",
      m.reviewName +
        " — через " +
        m.reviewDays +
        " дн. после первого приёма. Напоминание о покупке за " +
        m.reminderDays +
        " дн. до последней таблетки.",
      a,
    );
    if (!doctor && section === "med") {
      const f = el("form", undefined, a);
      const d = field(f, "Дата первого фактического приёма", "date", "", true);
      d.min = pack["Дата"] > m.prescribed ? pack["Дата"] : m.prescribed;
      d.max = current;
      const agreed = field(f, "Согласовано с врачом", "checkbox", "", true);
      const b = el("button", "Подтвердить первый приём", f);
      b.type = "submit";
      f.onsubmit = (e) => {
        e.preventDefault();
        const date = d.value;
        if (!agreed.checked || !date || date < d.min || date > today()) return;
        if (
          !confirm(
            "Подтверждаете, что уже приняли препарат «" +
              m.name +
              "» (" +
              m.dose +
              ") " +
              shortDate(date) +
              "? В дневнике появится отметка и включится ежедневный график на " +
              m.time +
              ".",
          )
        )
          return;
        recordDose(m, date, "Принял");
      };
    }
    return;
  }
  el("p", "Первый приём — " + shortDate(first), a);
  el(
    "p",
    m.reviewName +
      " — " +
      (review
        ? shortDate(review)
        : p.override?.["Последняя сдача"]
          ? "сдано " + shortDate(p.override["Последняя сдача"])
          : "уточнить дату"),
    a,
  );
  if (p.used > total)
    el("p", "Число отметок превышает запас. Проверьте пополнение.", a);
  if (m.enabled || !left) {
    el("p", "Последняя таблетка по расчёту — " + shortDate(last), a);
    el("p", "Купить следующую упаковку — " + shortDate(buy), a);
  } else el("p", "График выключен. Прогноз покупки приостановлен.", a);
}
function recordDose(m, date, status) {
  const k = date + "|" + m.id,
    tracked = m.tracking === "daily-unit";
  if (tracked && date > today())
    return alert("Нельзя отмечать приём за будущую дату.");
  if (
    tracked &&
    date === m.startDate &&
    status !== "Принял" &&
    !confirm(
      "Изменить первую отметку? Даты будут пересчитаны по следующему фактическому приёму. Если его нет, график отключится.",
    )
  )
    return;
  return commit(() => {
    if (status === "Снять отметку") delete data.logs[k];
    else
      data.logs[k] = {
        date,
        name: m.name,
        dose: m.dose,
        time: doseTime(m,date)||m.time,
        status,
        recorded: new Date().toISOString(),
      };
    if (tracked) {
      const first = takenDays(m, data.logs, today())[0];
      if (first) {
        m.startDate = first;
        m.enabled = true;
      } else {
        delete m.startDate;
        m.enabled = false;
      }
    }
  });
}
function doseTime(m,date){
  const rule=(m.timeRules||"").split(",").filter(x=>x&&x.slice(0,10)<=date).sort().pop()
  return rule?rule.slice(11):m.time
}
function doseExceptionDates(m){
  const old=(m.timeRules||"").split(",").filter(Boolean).sort()
  return new Set(m.doseExceptions===undefined?
    old.filter((r,i)=>old[i+1]?.startsWith(scheduleOffset(r.slice(0,10),1)+"=")).map(r=>r.slice(0,10)):
    m.doseExceptions.split(",").filter(Boolean))
}
function changeDoseTime(m,date,time,only,next,keep=false){
  const exceptions=doseExceptionDates(m)
  const rules=(m.timeRules||"").split(",").filter(x=>x&&(x.slice(0,10)<date||only&&x.slice(0,10)>next))
  if(only){rules.push(next+"="+doseTime(m,next));exceptions.add(date)}
  rules.push(date+"="+time)
  const map=new Map(rules.map(r=>[r.slice(0,10),r.slice(11)]))
  if(!only)for(const d of [...exceptions].sort()){
    if(d<date)continue
    if(!keep||keep!==true&&!keep.has(d)){exceptions.delete(d);continue}
    map.set(d,keep.get?keep.get(d)?.time||"":doseTime(m,d))
    map.set(scheduleOffset(d,1),time)
  }
  m.doseExceptions=[...exceptions].sort().join(",")
  m.timeRules=[...map].map(([d,t])=>d+"="+t).sort().join(",")
}
function dailyMeds(date) {
  const disputed = new Set(rows.filter(blocked).map((r) => r.key));
  const paused = new Set(
    plans()
      .filter((p) => p.issue)
      .map((p) => p.m.id),
  );
  return data.meds.filter(
    (m) =>
      scheduled(m, date) && doseTime(m,date) &&
      !paused.has(m.id) &&
      !disputed.has("meds:" + m.id) &&
      !disputed.has("logs:" + date + "|" + m.id),
  );
}
function routineOverlap(a,b){
  const first=a.Дата>b.Дата?a.Дата:b.Дата
  const last=[a.lastDay||"9999-12-31",b.lastDay||"9999-12-31"].sort()[0]
  const d=new Date(first)
  for(let i=0;i<7&&d.getUTCFullYear()<=9999&&d.toISOString().slice(0,10)<=last;i++,d.setUTCDate(d.getUTCDate()+1)){
    const n=String(d.getUTCDay())
    if((a.weekdays||"1234560").includes(n)&&(b.weekdays||"1234560").includes(n))return true
  }
  return false
}
function scheduleOffset(date,n){
  return new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10)
}
function routineExceptions(rows){
  const changes=new Map()
  const sorted=rows.filter(x=>!x.lastDay||x.lastDay>=x.Дата).sort((a,b)=>a.Дата.localeCompare(b.Дата))
  for(const [i,row] of sorted.entries()){
    const prior=sorted[i-1]
    if(prior?.lastDay&&row.exception===undefined&&scheduleOffset(prior.lastDay,2)===row.Дата&&row.seriesId)
      changes.set(scheduleOffset(row.Дата,-1),null)
    if(row.exception===true||(row.exception===undefined&&row.seriesId&&row.Дата===row.lastDay&&row.seriesUntil!==row.lastDay))
      changes.set(row.Дата,row)
  }
  for(const r of rows)for(const d of (r.omissions||"").split(",").filter(Boolean))changes.set(d,null)
  return changes
}
function retimeException(row,time){
  const copy={...row,time}
  if(row.metrics&&time!==row.time){
    const minutes=Number(time.slice(0,2))*60+Number(time.slice(3))
    const clock=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0")
    copy.from=clock(Math.max(0,minutes-30))
    copy.until=clock(Math.min(1440,minutes+30))
  }
  return copy
}
function preserveRoutine(next,changes){
  let cursor=next.Дата
  const parts=[]
  for(const [date,override] of [...changes].sort(([a],[b])=>a.localeCompare(b))){
    if(date<cursor||date>(next.lastDay||"9999-12-31"))continue
    if(cursor<date)parts.push({...next,Дата:cursor,lastDay:scheduleOffset(date,-1)})
    if(override)parts.push({...override,Дата:date,lastDay:date,exception:true,baseTime:next.time,seriesUntil:next.seriesUntil,weekdays:"1234560",seriesMask:next.weekdays,omissions:next.omissions})
    cursor=scheduleOffset(date,1)
  }
  if(!next.lastDay||cursor<=next.lastDay)parts.push({...next,Дата:cursor})
  return parts
}
function splitRoutineDay(item,start,series){
  if(item.seriesUntil===undefined)item.seriesUntil=item.lastDay||""
  if(item.seriesUntil!==item.Дата)item.seriesId=series
  if(item.exception===undefined)item.exception=false
  if(!item.lastDay||item.lastDay>start)data.lab.push({...item,Дата:scheduleOffset(start,1),seriesId:series,slotId:series,exception:false})
  item.lastDay=scheduleOffset(start,-1)
}
function editSchedule(item=null,medicine=false){
  if(doctor||day<today())return
  const start=day
  dirty=true
  main.replaceChildren()
  el("h2",medicine?item.name:item?"Изменить событие":"Новое событие").className="screen-title"
  focusScreen()
  note(shortDate(start)+" · "+(medicine?"Отметки и само назначение сохранятся.":"Без показателей это обычное напоминание."))
  const f=el("form")
  const scope=item?el("select",undefined,el("label","Применить изменение или удаление",f)):null
  if(scope){
    el("option","Только этот день",scope).value="one"
    el("option","С этого дня и далее",scope).value="all"
    if(!medicine&&start>today())el("option","Вся серия с сегодняшнего дня",scope).value="series"
    scope.style.width="100%"
  }
  const tomorrow=new Date(Date.parse(start)+86400000).toISOString().slice(0,10)
  const only=()=>scope?.value==="one"
  const series=item?.seriesId||item?.slotId||item?.time
  const cutoff=()=>scope?.value==="series"?today():start
  const siblings=()=>availableLabRows("dailyRoutine").filter(x=>(x.seriesId||x.slotId||x.time)===series)
  const omissions=()=>[...new Set(siblings().flatMap(x=>(x.omissions||"").split(",")).filter(d=>d>=cutoff()))]
  const choice=item?el("div",undefined,f):null
  const changes=!item?new Map():medicine?new Map([...doseExceptionDates(item)].map(d=>[d,doseTime(item,d)?{time:doseTime(item,d)}:null])):routineExceptions(siblings())
  const boxes=new Map()
  const controls=new Map()
  const selected=base=>new Map([...boxes].filter(([,box])=>box.checked&&!box.disabled).map(([d])=>{
    const value=controls.get(d).input.value
    return [d,value?retimeException(changes.get(d)||base||{},value):null]
  }))
  let refreshChoices=()=>{}
  if(item)el("strong","Исключения серии",choice)
  const keep=item?field(choice,"Сохранить разовые изменения и отмены","checkbox"):null
  if(item){
    keep.checked=true
    choice.hidden=true
    const info=el("small","",choice)
    keep.parentElement.hidden=!changes.size
    const reasons=new Map()
    for(const d of [...changes.keys()].sort()){
      const change=changes.get(d)
      const label=shortDate(d)+" · "+(change?[change.time,change.title,change.metrics].filter(Boolean).join(" · "):"Отмена")
      const row=el("div",undefined,choice)
      row.style.cssText="padding:10px 0;border-bottom:1px solid #8884"
      const box=field(row,label,"checkbox")
      const actions=el("div",undefined,row)
      actions.className="row"
      const input=field(actions,"Время · "+shortDate(d),"time",change?.time||"")
      const reset=el("button","Вернуть по расписанию",actions)
      reset.type="button"
      const update=()=>{box.checked=true;refreshChoices()}
      input.oninput=input.onchange=update
      reset.onclick=()=>{box.checked=false;refreshChoices()}
      controls.set(d,{input,reset,actions})
      reasons.set(d,el("small","",box.parentElement))
      box.checked=true
      boxes.set(d,box)
    }
    refreshChoices=()=>{
      choice.hidden=only()
      if(only()){for(const {input} of controls.values())input.disabled=true;return}
      let count=0
      for(const [d,box] of boxes){
        const past=d<cutoff()
        const outside=!medicine&&(!repeat.checked||d<beginDate.value||endDate.value&&d>endDate.value)
        box.disabled=!!(past||outside)
        const {input,reset,actions}=controls.get(d)
        actions.hidden=box.disabled
        input.disabled=box.disabled
        input.required=box.checked&&!!changes.get(d)
        reset.disabled=box.disabled||!box.checked
        reasons.get(d).textContent=past?" · До начала изменений":outside?" · Вне нового периода":!box.checked?" · По расписанию":input.value?" · На "+input.value:" · Отменено"
        box.parentElement.style.opacity=box.disabled?"0.55":"1"
        if(!box.disabled)count++
      }
      const total=selected().size
      keep.disabled=!count
      keep.checked=count>0&&total===count
      keep.indeterminate=total>0&&total<count
      info.textContent=boxes.size?("Выбрано "+total+" из "+count+". Укажите время для отдельной даты или верните её к графику. Изменения вступят в силу после сохранения."):"Разовых изменений и отмен нет."
    }
    keep.onchange=()=>{for(const box of boxes.values())if(!box.disabled)box.checked=keep.checked;refreshChoices()}
    for(const box of boxes.values())box.onchange=refreshChoices
    scope.onchange=refreshChoices
  }
  const related=x=>x!==item&&(!x.lastDay||x.lastDay>=cutoff())&&(x.seriesId||x.slotId||x.time)===series
  function splitRoutine(){
    const previous=new Date(Date.parse(cutoff())-86400000).toISOString().slice(0,10)
    if(only())return splitRoutineDay(item,start,series)
    for(const x of availableLabRows("dailyRoutine").filter(related))x.lastDay=previous
    item.lastDay=previous
  }
  const title=medicine?null:field(f,"Название","text",item?.title||"",true)
  const time=field(f,"Время","time",medicine?doseTime(item,start):item?.time||"",true)
  if(item&&changes.has(start)){
    let normal=item.baseTime
    if(medicine){
      let d=start
      while(changes.has(d))d=scheduleOffset(d,1)
      normal=doseTime(item,d)||item.time
    }else if(!normal){
      normal=siblings().filter(x=>x.Дата>start&&(!x.lastDay||x.lastDay>=x.Дата)&&!changes.has(x.Дата)).sort((a,b)=>a.Дата.localeCompare(b.Дата))[0]?.time
    }
    if(normal){
      let isOne=true
      const values=[normal,time.value]
      const refresh=refreshChoices
      refreshChoices=()=>{
        if(isOne!==only()){
          values[Number(isOne)]=time.value
          isOne=only()
          time.value=values[Number(isOne)]
        }
        refresh()
      }
      scope.onchange=refreshChoices
    }
  }
  const checks=[]
  let repeat,beginDate,endDate
  const weekdays=[]
  if(!medicine){
    {
      const dates=el("div",undefined,f)
      const hint=item?el("small","Чтобы изменить дни и даты, выберите «С этого дня и далее».",f):null
      if(item){
        el("p","До новой даты начала будет перерыв.",dates)
      }
      beginDate=field(dates,"Дата начала","date",start,true)
      repeat=field(dates,"Повторять","checkbox")
      repeat.checked=!item||!!item.seriesId||item.lastDay!==item.Дата
      const options=el("div",undefined,dates)
      el("strong","Дни недели",options)
      const group=el("div",undefined,options)
      group.style.cssText="display:flex;flex-wrap:wrap;gap:6px;margin:8px 0"
      for(const [i,label] of ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].entries()){
        const box=field(group,label,"checkbox")
        box.checked=(item?.seriesMask||item?.weekdays||"1234560").includes(String((i+1)%7))
        box.parentElement.style.cssText="display:flex;flex-direction:column;align-items:center;flex:1;min-width:30px"
        weekdays.push([String((i+1)%7),box])
      }
      endDate=field(options,"Последний день включительно · можно оставить пустым","date",item?(item.seriesUntil??item.lastDay??""):"")
      beginDate.onchange=()=>{endDate.min=beginDate.value}
      beginDate.onchange()
      const refreshDates=()=>{
        if(hint)hint.hidden=!only()
        dates.hidden=beginDate.disabled=repeat.disabled=only()
        beginDate.min=item?cutoff():today()
        options.hidden=endDate.disabled=only()||!repeat.checked
      }
      if(scope)scope.onchange=()=>{refreshDates();refreshChoices()}
      repeat.onchange=()=>{refreshDates();refreshChoices()}
      beginDate.oninput=endDate.oninput=refreshChoices
      beginDate.onchange=()=>{endDate.min=beginDate.value;refreshChoices()}
      endDate.onchange=refreshChoices
      refreshDates()
    }
    el("strong","Показатели для мониторинга",f)
    for(const name of ["АД","Пульс","Вес","Температура","Сатурация","Самочувствие"]){
      const box=field(f,name,"checkbox")
      box.checked=(item?.metrics||"").split(",").includes(name)
      checks.push([name,box])
    }
  }
  el("button","Сохранить",f).type="submit"
  f.onsubmit=e=>{
    e.preventDefault()
    const t=time.value
    if(medicine){
      if(data.meds.some(m=>m!==item&&scheduled(m,start)&&m.name===item.name&&doseTime(m,start)===t))return alert("Такой приём уже есть.")
      const saved=selected()
      if(!only())for(const [d,change] of saved){
        if(change&&data.meds.some(m=>m!==item&&scheduled(m,d)&&m.name===item.name&&doseTime(m,d)===change.time))return alert("Такой приём уже есть "+shortDate(d))
      }
      return commit(()=>changeDoseTime(item,start,t,only(),tomorrow,saved))
    }
    if(!title.value.trim())return title.focus()
    const single=only()||!repeat.checked
    const first=only()?start:beginDate.value
    const mask=only()?(item.weekdays||"1234560"):single?"1234560":weekdays.filter(([,box])=>box.checked).map(([n])=>n).join("")
    if(!mask)return alert("Выберите хотя бы один день недели.")
    const until=only()?(item.seriesUntil??item.lastDay??""):single?first:endDate.value
    const period={Дата:first,weekdays:mask,seriesUntil:until}
    if(single||until)period.lastDay=single?first:until
    if(!routineOverlap(period,period))return alert("В выбранном периоде нет отмеченных дней недели.")
    const metrics=checks.filter(([,box])=>box.checked).map(([name])=>name).join(",")
    const minutes=Number(t.slice(0,2))*60+Number(t.slice(3))
    const clock=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0")
    const sameTime=item?.time===t&&item.metrics
    const next={dailyRoutine:true,...period,time:t,title:title.value.trim(),metrics,
      event:metrics?"monitor":"routine",slotId:item?.slotId||item?.time||id(),
      from:metrics?(sameTime?item.from:clock(Math.max(0,minutes-30))):"",
      until:metrics?(sameTime?item.until:clock(Math.min(1440,minutes+30))):""}
    if(item&&(!item.lastDay||item.seriesId||item.Дата!==item.lastDay))next.seriesId=series
    next.exception=!!only()
    next.seriesMask=only()?(item.seriesMask||mask):mask
    next.baseTime=only()?(item.baseTime||item.time):t
    const saved=selected(next)
    next.omissions=only()?omissions().join(","):[...saved].filter(([,v])=>!v).map(([d])=>d).join(",")
    const parts=item&&!single&&saved.size?preserveRoutine(next,saved):[next]
    if(!parts.some(p=>routineOverlap(p,p)))return alert("После отмен в этом периоде нет событий. Измените даты или снимите сохранение исключений.")
    if(availableLabRows("dailyRoutine").some(x=>x!==item&&!(item&&related(x))&&parts.some(p=>p.time===x.time&&routineOverlap(p,x))))return alert("В один из выбранных дней на это время уже есть событие.")
    commit(()=>{
      if(item)splitRoutine()
      if(item&&!only())for(const x of siblings())x.omissions=(x.omissions||"").split(",").filter(d=>d<cutoff()).join(",")
      if(!only()){
        const active=parts.find(p=>routineOverlap(p,p))
        const d=new Date(active.Дата)
        while(!active.weekdays.includes(String(d.getUTCDay())))d.setUTCDate(d.getUTCDate()+1)
        day=d.toISOString().slice(0,10)
      }
      if(item?.Дата===start){delete item.lastDay;Object.assign(item,parts.shift())}
      data.lab.push(...parts)
    })
  }
  if(item)btn("Убрать из расписания",()=>{
    if(confirm("Убрать событие и напоминания "+(only()?"только на "+shortDate(start):"с "+shortDate(cutoff())+" и далее")+"? История сохранится.")){
      commit(()=>{
        if(medicine)return changeDoseTime(item,start,"",only(),tomorrow)
        if(only())item.omissions=[...omissions(),start].join(",")
        splitRoutine()
      })
    }
  })
  cancelForm(f,render)
}
function med() {
  const nowDay = today();
  if (day === calendarDay) day = nowDay;
  calendarDay = nowDay;
  const tools = el("div");
  tools.className = "row screen-tools";
  btn("История приёма", () => go("history"), tools);
  if (data.meds.length) btn("План лечения", () => go("therapy"), tools);
  const dateBar=el("div")
  dateBar.className="schedule-date"
  const moveDay=n=>{day=n?scheduleOffset(day,n):today();render()}
  btn("‹",()=>moveDay(-1),dateBar).setAttribute("aria-label","Предыдущий день")
  let date = field(dateBar, "Дата", "date", day, true);
  btn("›",()=>moveDay(1),dateBar).setAttribute("aria-label","Следующий день")
  if(day!==today())btn("К сегодняшней дате",()=>moveDay(0),dateBar)
  if(!doctor&&day>=today()){
    const add=el("div")
    add.className="day-actions"
    btn("＋ Событие",()=>editSchedule(),add)
    btn("＋ Приём лекарства",()=>editMed({id:id(),name:"",dose:"",time:"",days:[0,1,2,3,4,5,6],startDate:day,enabled:false,source:""}),add)
  }
  sectionPicker("События дня",[["all","Все"],["med","Лекарства"],["routine","Контроль и режим"]],scheduleView,k=>{scheduleView=k;render()})
  const routine=dailyRoutine(day)
  if(!routine.length&&scheduleView!=="med")monitorCard(day);
  date.oninput = date.onchange = () => {
    if (!date.isConnected) return;
    day = date.value || today();
    render();
  };
  const disputed = new Set(rows.filter(blocked).map((r) => r.key));
  const incomplete = [...disputed].some(
    (k) => k.startsWith("meds:") || k.startsWith("logs:" + day + "|"),
  );
  if (incomplete) {
    note(
      "Расписание неполное. Есть расхождения в назначениях или отметках. Спорные позиции не включены в подсчёт. Сверьте их с назначениями врача в разделе «Облако».",
    );
    btn("Сравнить варианты", () => go("account"));
  }
  const active = dailyMeds(day);
  let done = active.filter(
    (m) => data.logs[day + "|" + m.id]?.status === "Принял",
  ).length;
  if(scheduleView!=="routine"&&!active.length)el("p","На эту дату нет приёмов лекарств.")
  if(scheduleView!=="routine"&&active.length){
  el(
    "p",
    (incomplete ? "Без спорных позиций · " : "") +
      `Принято ${done} из ${active.length}`,
  );
  let pr = el("progress");
  pr.max = active.length || 1;
  pr.value = done;
  }
  const visible=scheduleView==="routine"?routine:scheduleView==="med"?active:[...routine,...active]
  visible
    .sort((a, b) => doseTime(a,day).localeCompare(doseTime(b,day)))
    .forEach((m) => {
      if(m.dailyRoutine===true)return routineRow(m,day)
      let a = el("article");
      el("strong", `${doseTime(m,day)} · ${m.name} · ${m.dose}`, a);
      if(m.doseDetail)el("small",m.doseDetail,a)
      let k = day + "|" + m.id;
      a.dataset.slot="med"+doseTime(m,day)
      a.dataset.pending=String(!data.logs[k]?.status)
      const status=data.logs[k]?.status || "Нет отметки";
      el("p",status,a).className="dose-status "+(status==="Принял"?"is-done":status==="Пропустил"?"is-skipped":"is-empty");
      let r = el("div", undefined, a);
      r.className = "dose-actions";
      ["Принял", "Пропустил", "Снять отметку"].forEach((s) =>
        btn(s, () => recordDose(m, day, s), r),
      );
      if(!doctor&&day>=today())btn("Изменить время или убрать",()=>editSchedule(m,true),a)
    });
  if (scheduleView==="routine"&&!visible.length&&!main.querySelector("article")) note("На эту дату нет измерений и других событий в расписании.");
}
function orders() {
  const disputed = new Set(rows.filter(blocked).map((r) => r.key));
  btn("Добавить назначение", () =>
    editMed({
      id: id(),
      name: "",
      dose: "",
      time: "",
      days: [],
      enabled: false,
      source: "",
    }),
  ).className = "primary";
  data.meds.forEach((m) => {
    let a = el("article");
    el("strong", m.name, a);
    if (disputed.has("meds:" + m.id)) {
      el(
        "p",
        "Варианты расходятся. Сначала сравните их в разделе «Облако».",
        a,
      );
      return;
    }
    el(
      "p",
      `${doseTime(m,day) || "Вне расписания"} · ${m.dose} · ${courseStatus(m, day) || "Активно"}`,
      a,
    );
    if (m.startDate || m.endDate) {
      const format = (d) => d.split("-").reverse().join(".");
      el(
        "p",
        [
          "Курс",
          m.startDate && "с " + format(m.startDate),
          m.endDate && "по " + format(m.endDate) + " включительно",
        ]
          .filter(Boolean)
          .join(" "),
        a,
      );
    }
    btn("Настроить по назначению врача", () => editMed(m), a);
  });
}
function intakeHistory() {
  const entries = Object.values(data.logs).sort(
    (a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time),
  );
  let lastDate;
  paged(
    entries,
    (x) => {
      if (lastDate !== x.date) el("h3", shortDate((lastDate = x.date)));
      const card = el("article");
      el("strong", x.time + " · " + x.name, card);
      el("p", x.dose + " · " + x.status, card);
    },
    "Отметок о приёме пока нет.",
  );
}
function paged(items, draw, empty = "Записей пока нет.") {
  const size = 7;
  if (!items.length) return el("p", empty);
  const count = Math.ceil(items.length / size);
  page = Math.min(page, count - 1);
  items.slice(page * size, (page + 1) * size).forEach(draw);
  if (count === 1) return;
  const controls = el("div");
  controls.className = "row pagination";
  const turn = (step) => {
    page += step;
    render();
    focusScreen();
  };
  btn("Назад", () => turn(-1), controls).disabled = page === 0;
  el("small", "Страница " + (page + 1) + " из " + count, controls);
  btn("Дальше", () => turn(1), controls).disabled = page + 1 === count;
}
function editMed(m) {
  dirty = true;
  main.replaceChildren();
  el("h2", "Подтверждение назначения").className = "screen-title";
  focusScreen();
  let f = el("form"),
    name = field(f, "Препарат", "text", m.name, true),
    dose = field(f, "Доза", "text", m.dose, true),
    time = field(f, "Время", "time", doseTime(m,today())||m.time, true),
    source = field(
      f,
      "Источник / дата подтверждения врача",
      "text",
      m.source,
      true,
    );
  const restore=m.timeRules?field(f,"Установить указанное время с сегодняшнего дня и отменить будущие исключения","checkbox"):null
  const startDate = field(f, "Начало курса", "date", m.startDate),
    endDate = field(f, "Последний день курса", "date", m.endDate);
  el(
    "small",
    "Обе даты входят в курс. Если срок не ограничен, оставьте поля пустыми.",
    f,
  );
  let checks = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"].map((d, i) => {
    let l = el("label", d, f),
      c = el("input", undefined, l);
    c.type = "checkbox";
    c.checked = m.days.includes(i);
    return c;
  });
  let l = el("label", "Активировать подтверждённое расписание", f),
    en = el("input", undefined, l);
  en.type = "checkbox";
  en.checked = m.enabled;
  if (m.tracking === "daily-unit") {
    for (const box of checks) box.disabled = true;
    startDate.disabled = endDate.disabled = true;
    if (m.endDate) {
      const clearEnd = field(f, "Убрать дату окончания курса", "checkbox");
      clearEnd.onchange = () => {
        endDate.value = clearEnd.checked ? "" : m.endDate;
      };
    }
    en.disabled = !m.startDate;
    el(
      "p",
      "Учёт по одной таблетке в сутки. Начало графика определяется подтверждённым первым приёмом.",
      f,
    );
  }
  let b = el("button", "Сохранить", f);
  b.type = "submit";
  f.onsubmit = (e) => {
    e.preventDefault();
    let days = checks.flatMap((c, i) => (c.checked ? [i] : []));
    if (en.checked && !days.length) return alert("Укажите подтверждённые дни");
    if (startDate.value && endDate.value && startDate.value > endDate.value)
      return alert("Последний день курса не может быть раньше начала.");
    commit(() => {
      let n = {
        ...m,
        id: m.id,
        name: name.value,
        dose: dose.value,
        time: time.value,
        source: source.value,
        days,
        enabled: en.checked,
      };
      if(m.timeRules){
        n.time=m.time
        if(restore.checked||time.value!==(doseTime(m,today())||m.time))changeDoseTime(n,today(),time.value,false)
      }
      if (startDate.value) n.startDate = startDate.value;
      else delete n.startDate;
      if (endDate.value) n.endDate = endDate.value;
      else delete n.endDate;
      let i = data.meds.findIndex((x) => x.id === m.id);
      if (i < 0) data.meds.push(n);
      else data.meds[i] = n;
    });
  };
  cancelForm(f, render);
}
function records(key, fields) {
  btn({health:"Добавить измерения",stock:"Добавить препарат",lab:"Добавить обследование"}[key]||"Добавить запись", () => recordForm(key, fields)).className = "primary";
  const items = data[key]
    .map((x, i) => ({ x, i }))
    .filter(
      ({ x }) =>
        !(
          key === "lab" &&
          (x.iqConfig === true || x.iqos === true || x.dailyRoutine === true || x.labMeasure === true || x.labObservation === true ||
            x.labReference === true ||
            x.reportIndex === true ||
            x.therapySource === true ||
            x.therapyNote === true ||
            x.labDocument === true ||
            x.labPlan === true)
        ) &&
        !(
          key === "stock" &&
          x.medId &&
          data.meds.some((m) => m.id === x.medId && m.tracking === "daily-unit")
        ),
    )
    .sort((a, b) => b.x["Дата"].localeCompare(a.x["Дата"]) || b.i - a.i);
  if(key==="stock"&&cardTarget){
    const index=items.findIndex(({x})=>keys.get(x)===cardTarget)
    if(index>=0)page=Math.floor(index/7)
  }
  paged(items, ({ x, i }) => {
    const card = el("article");
    if(key==="health"){
      card.className="reading-card"
      el("strong",[shortDate(x.Дата),x.Время].filter(Boolean).join(" · "),card)
    }
    if(key==="stock")markDestination(card,x)
    if (key === "lab") {
      el(
        "strong",
        x["Обследование / врач"] + " · " + shortDate(x["Дата"]),
        card,
      );
      reportButtons(x, card);
    }
    for (const [name, value] of Object.entries(x))
      if (
        value && !(key==="health"&&["Дата","Время","routineSlot"].includes(name)) &&
        !(key === "lab" && ["Дата", "Обследование / врач", "consultDoctor", "phoneExt", "phoneDigest"].includes(name))
      )
        el("p", name + ": " + value, card);
    btn("Изменить", () => recordForm(key, fields, x), card);
    btn(
      "Удалить",
      () => {
        if (confirm("Удалить запись?")) commit(() => data[key].splice(i, 1));
      },
      card,
    );
  });
}
function reportSources(record) {
  const key = keys.get(record),
    links = new Set();
  for (const index of availableLabRows("reportIndex"))
    for (const pair of String(index.links || "").split("\n")) {
      const [from, to] = pair.split("|");
      if (from === key) links.add(to);
    }
  const linked = availableLabRows("labDocument").filter(
    (doc) => links.has(keys.get(doc)) || labDocumentLinks(doc).includes(key),
  );
  return { key, links, linked };
}
function reportButtons(record, card) {
  const { key, links, linked } = reportSources(record);
  const bar = el("div", undefined, card);
  bar.className = "report-files";
  if (record.phoneDigest && !doctor)
    btn("Оригинал с iPhone", () => showLabSources(record, [], true), bar);
  for (const doc of linked)
    btn(
      "Открыть " +
        (doc.fileMime === "application/pdf" ? "PDF" : "фото") +
        " · " +
        doc["Название"],
      () => showLabDocument(doc),
      bar,
    ).className = "primary";
  for (const source of availableLabRows("therapyNote")) {
    if (!links.has(keys.get(source))) continue;
    btn(
      "Открыть сводку пациента",
      () => {
        const dialog = labDialog(source["Обследование / врач"]);
        for (const field of ["Результат / статус", "Источник / рекомендации"])
          if (source[field])
            el("p", source[field], dialog).style.whiteSpace = "pre-wrap";
      },
      bar,
    );
  }
  if (!linked.length && !record.phoneDigest) el("small", "Оригинал не прикреплён", bar);
  if (!key || rows.some((r) => r.key === key && blocked(r))) return;
  btn("Прикрепить документ", () => showLabSources(record, linked, true), bar);
}
function recordForm(key, fields, editing, routineSlot, heading,scheduledDate) {
  dirty = true;
  main.replaceChildren();
  el("h2", heading || (editing ? "Изменить запись" : {health:"Измерения и симптомы",stock:"Новый препарат в аптечке",lab:"Новое обследование"}[key]||"Новая запись")).className =
    "screen-title";
  focusScreen();
  const f = el("form");
  const inputs = fields.map(([n, t, v, r]) =>{
    if(key==="health"&&!routineSlot){
      const group={"АД верхнее":"Основные показатели","Выпито жидкости, мл":"Баланс жидкости","Головокружение":"Симптомы и заметки"}[n]
      if(group)el("h3",group,f)
    }
    return field(f, n, t, editing ? (editing[n] ?? "") : v, r)
  });
  if(routineSlot && key==="health"){
    inputs[0].readOnly=true;
    inputs[1].required=true;
    el("small","Указано время по расписанию. Если измеряли позже, укажите фактическое время. Замер останется связан с этим событием.",f);
  }
  const b = el(
    "button",
    editing ? "Сохранить изменения" : "Сохранить запись",
    f,
  );
  b.type = "submit";
  b.className = "primary";
  f.onsubmit = (e) => {
    e.preventDefault();
    const values = Object.fromEntries(
      fields.map(([n], i) => [n, inputs[i].value]),
    );
    if(routineSlot&&key==="health"){
      if(!inputs.slice(2).some(n=>n.value.trim()))return alert("Введите хотя бы один показатель.");
      values.routineSlot=routineSlot;
    }
    const owner=db;
    commit(() => {
      if (editing) Object.assign(editing, values);
      else {
        page = 0;
        data[key].push(values);
      }
    }).then(()=>{
      if(!scheduledDate||owner!==db||dirty)return;
      const item=dailyRoutine(scheduledDate).find(i=>(i.slotId||i.time)===routineSlot);
      if(!item)return;
      const missing=routineMissing(item,scheduledDate);
      if(missing.length){
        const info=el("p",item.time+" · Осталось внести — "+missing.join(", "));
        info.className="note";
        info.role="status";
        main.querySelector(".screen-title")?.after(info);
      }
    });
  };
  cancelForm(f, () => {
    render();
    focusScreen();
  });
}
function dailyRoutine(date){
  const weekday=String(new Date(date).getUTCDay())
  return availableLabRows("dailyRoutine").filter(x=>x.Дата<=date&&(!x.lastDay||date<=x.lastDay)&&(!x.weekdays||x.weekdays.includes(weekday))&&typeof x.time==="string").sort((a,b)=>a.time.localeCompare(b.time))
}
function routineMissing(item,date){
  const entries=data.health.filter(x=>x.Дата===date&&(x.routineSlot?x.routineSlot===(item.slotId||item.time):x.Время>=item.from&&x.Время<item.until))
  const fields={"АД":["АД верхнее","АД нижнее"],"Пульс":["Пульс"],"Вес":["Вес кг"],"Температура":["Температура °C"],"Сатурация":["SpO2 %"],"Самочувствие":["Самочувствие / моча / высыпания"]}
  return (item.metrics||"").split(",").filter(Boolean).filter(m=>!entries.some(x=>fields[m]?.every(k=>String(x[k]??"").trim())))
}
function openMeasurements(date,item,time=item?.time,fromHome=false){
  tab=fromHome?"today":"health";page=0
  const names={"АД":["АД верхнее","АД нижнее"],"Пульс":["Пульс"],"Вес":["Вес кг"],"Температура":["Температура °C"],"Сатурация":["SpO2 %"],"Самочувствие":["Самочувствие / моча / высыпания"]}
  const list=item?routineMissing(item,date):["АД","Пульс","Вес","Температура","Сатурация"]
  const fields=healthFields(date).filter(([key])=>["Дата","Время",...list.flatMap(x=>names[x])].includes(key))
  if(time)fields[1][2]=time
  recordForm("health",fields,null,item?.slotId||item?.time,time+" · "+(item?.title||"Ежедневный контроль"),item?date:null)
}
function reconcileReminders(){
  const worker=navigator.serviceWorker?.controller;
  if(!worker||doctor||local||expired||!db)return;
  const routes=[];
  for(const date of [today(),scheduleOffset(today(),-1)]){
    const checks=dailyRoutine(date).filter(x=>x.metrics);
    const meds=dailyMeds(date);
    for(const time of new Set(checks.map(x=>x.time))){
      if(checks.filter(x=>x.time===time).every(x=>!routineMissing(x,date).length))
        routes.push("monitor@"+date+"@"+time);
    }
    for(const time of new Set(meds.map(m=>doseTime(m,date)))){
      if(meds.filter(m=>doseTime(m,date)===time).every(m=>data.logs[date+"|"+m.id]?.status))
        routes.push("med@"+date+"@"+time);
    }
  }
  if(routes.length)worker.postMessage({type:"iga-completed",routes});
}
function routineRow(item,date){
  const card=el("article")
  card.dataset.slot=(item.metrics?"monitor":"routine")+item.time
  el("strong",item.time+" · "+item.title,card)
  if(item.weekdays&&item.Дата!==item.lastDay)el("small"," · "+(item.weekdays.length===7?"Ежедневно":[...item.weekdays].map(n=>["Вс","Пн","Вт","Ср","Чт","Пт","Сб"][n]).join(", "))+(item.seriesUntil?" по "+shortDate(item.seriesUntil):""),card)
  if(!doctor&&date>=today())btn("Изменить или убрать",()=>editSchedule(item),card)
  if(!item.metrics)return
  const missing=routineMissing(item,date)
  el("p",missing.length?missing.join(", "):"✓ Измерения внесены",card).className=missing.length?"":"dose-status is-done"
  if(!doctor&&date<=today()&&missing.length)btn("Внести измерения",()=>{
    openMeasurements(date,item)
  },card)
}
function monitorCard(date,parent=main) {
  if(doctor)return
  const routine=dailyRoutine(date)
  if(routine.length){
    const checks=routine.filter(x=>x.metrics)
    if(!checks.length)return
    const left=checks.filter(x=>routineMissing(x,date).length)
    const card=el("article",undefined,parent)
    el("strong","Измерения сегодня",card)
    el("p",left.length?"Без записи · "+left.map(x=>x.time).join(" · "):"✓ Все измерения внесены",card)
    btn("К измерениям",()=>{day=date;go("med","routine")},card)
    return
  }
  if(availableLabRows("dailyRoutine").some(x=>x.Дата<=date))return
  const entries=data.health.filter(x=>x["Дата"]===date)
  const present=(r,key)=>String(r[key]??"").trim()!==""
  const measures=[["АД","АД верхнее","АД нижнее"],["Пульс","Пульс"],["Вес","Вес кг"],["Температура","Температура °C"],["Сатурация","SpO2 %"]]
  const missing=measures.filter(([, ...keys])=>!entries.some(r=>keys.every(key=>present(r,key))))
  const card=el("article",undefined,parent)
  const time=localStorage.getItem("iga-monitor-"+db.owner)
  el("strong",(time?time+" · ":"")+"Ежедневный контроль · "+(5-missing.length)+"/5",card)
  el("p",missing.length?"Осталось измерить · "+missing.map(x=>x[0]).join(", "):"✓ Все показатели внесены",card)
  if(date<=today())btn("Внести измерения",()=>{
    tab="health";page=0
    recordForm("health",healthFields(date))
  },card)
}
function healthFields(date) {
  return [
    ["Дата", "date", date, true],
    ["Время", "time", date===today()?new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Almaty",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date()):""],
    ["АД верхнее", "number", ""],
    ["АД нижнее", "number", ""],
    ["Пульс", "number", ""],
    ["Вес кг", "number", ""],
    ["Температура °C", "number", ""],
    ["SpO2 %", "number", ""],
    ["Выпито жидкости, мл", "number", ""],
    ["Выделено жидкости, мл", "number", ""],
    ["Головокружение", "text", ""],
    ["Слабость", "text", ""],
    ["Состояние ЖКТ", "text", ""],
    ["Самочувствие / моча / высыпания", "textarea", ""],
  ];
}
function health() {
  records("health",healthFields(today()));
  note(
    "При тяжёлой одышке, обмороке, чёрном стуле или сильной боли в животе — 103/112. При температуре ≥38 °C на иммуносупрессии срочно свяжитесь с врачом. Приложение не оценивает состояние автоматически.",
  );
}
function lab() {
  sectionPicker("Разделы обследований",[["trends","Графики"],["plan","План"],["visits","Записи"],["files","Бланки"]],labView,k=>{page=0;labView=k;render()})
  if(labView==="plan"){renderLabPlan();main.querySelector(".exam-plan").open=true;return}
  if(labView==="trends")return renderLabTrends()
  if(labView==="files"){renderLabDocuments();main.lastElementChild.open=true;return}
  el("h3", "Анализы и консультации");
  records("lab", [
    ["Дата", "date", today(), true],
    ["Обследование / врач", "text", "", true],
    ["Результат / статус", "textarea", ""],
    ["Единицы и референс", "text", ""],
    ["Источник / рекомендации", "textarea", ""],
  ]);
}
const labPlanFields = [
  ["Анализы", "text", "", true],
  ["Срок", "date", ""],
  ["Последняя сдача", "date", ""],
  ["Периодичность", "text", ""],
  ["Источник / примечание", "textarea", ""],
];
function repeatRule(row) {
  if (row.repeatRule)
    return /^[1-9]\d{0,2}[dwm]$/.test(row.repeatRule) ? row.repeatRule : "";
  const s = (row.Периодичность || "").trim();
  if (/^ежемесячно(?: |$)/i.test(s)) return "1m";
  if (/^еженедельно(?: |$)/i.test(s)) return "1w";
  const m = s.match(/^кажд(?:ые|ую|ый) (\d+) (недел|месяц|дн|день)/i);
  return m
    ? m[1] + ({ недел: "w", месяц: "m" }[m[2].toLowerCase()] || "d")
    : "";
}
function nextExam(day, rule) {
  if (!day || !rule) return "";
  const date = new Date(day + "T00:00:00Z"),
    n = Number(rule.slice(0, -1));
  if (rule.endsWith("m")) {
    const last = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + n + 1, 0),
    );
    date.setUTCMonth(
      date.getUTCMonth() + n,
      Math.min(last.getUTCDate(), date.getUTCDate()),
    );
  } else date.setUTCDate(date.getUTCDate() + n * (rule.endsWith("w") ? 7 : 1));
  return date.toISOString().slice(0, 10);
}
function examActions(parent, row, generated = false) {
  if (doctor) return;
  const actions = el("div", undefined, parent);
  actions.className = "exam-actions";
  function open(done) {
    dirty = true;
    const dialog = labDialog(
      done
        ? examType(row)==="Консультации"
          ? "Отметить посещение"
          : "Отметить сдачу"
        : "Перенести обследование",
    );
    dialog.addEventListener(
      "close",
      () => {
        dirty = false;
      },
      { once: true },
    );
    el("p", row.Анализы, dialog);
    if (row.Периодичность) el("small", row.Периодичность, dialog);
    const form = el("form", undefined, dialog);
    const date = field(
      form,
      done
        ? examType(row)==="Консультации"
          ? "Дата посещения"
          : "Дата сдачи"
        : "Новая дата",
      "date",
      done ? today() : row.Срок,
      true,
    );
    if (done) date.max = today();
    else date.min = today();
    const rule = repeatRule(row);
    if (done) el("p", "Повторять от фактической даты", form);
    const select = el("select", undefined, form);
    select.setAttribute("aria-label", "Повторять");
    for (const [unit, label] of [
      ["", "Без автоповтора"],
      ["d", "Каждые N дней"],
      ["w", "Каждые N недель"],
      ["m", "Каждые N месяцев"],
    ])
      select.add(new Option(label, unit));
    select.value = rule.slice(-1);
    const count = field(
      form,
      "Интервал",
      "number",
      rule.slice(0, -1) || "1",
      true,
    );
    count.min = "1";
    count.step = "1";
    count.max = "365";
    const preview = el("p", "", form);
    function update() {
      select.hidden = !done;
      count.disabled = !done || !select.value;
      count.parentElement.hidden = count.disabled;
      const next =
        done && select.value && count.validity.valid && date.validity.valid
          ? nextExam(date.value, count.value + select.value)
          : "";
      preview.textContent = done
        ? next
          ? "Следующая сдача — " + shortDate(next)
          : "Без следующей даты. Проверьте периодичность."
        : "Меняется только срок в дневнике. Согласуйте перенос с врачом.";
    }
    form.oninput = update;
    update();
    const save = el(
      "button",
      done ? (examType(row)==="Консультации"?"Подтвердить посещение":"Подтвердить сдачу") : "Сохранить перенос",
      form,
    );
    save.className = "primary";
    form.onsubmit = (e) => {
      e.preventDefault();
      if (done && row["Последняя сдача"] >= date.value)
        return alert("Дата должна быть позже предыдущей сдачи.");
      if (!done && row["Последняя сдача"] >= date.value)
        return alert("Выберите дату после последней сдачи.");
      if (!done && date.value === row.Срок)
        return alert("Выберите другую дату.");
      dialog.close();
      commit(() => {
        if (generated) data.lab.push(row);
        if (done) {
          row["Последняя сдача"] = date.value;
          row.planChecked="";row.planAuto="";
          row.examDates = [row.examDates, date.value]
            .filter(Boolean)
            .join("\n");
          row.repeatRule = select.value ? count.value + select.value : "none";
          row.Срок = select.value ? nextExam(date.value, row.repeatRule) : "";
        } else {
          row.previousDue = row.Срок;
          row.Срок = date.value;
        }
      });
    };
  }
  btn(examType(row)==="Консультации" ? "Посетил" : "Сдано", () => open(true), actions);
  btn(row.Срок ? "Перенести" : "Назначить дату", () => open(false), actions);
}
function examRows() {
  const tracked = plans();
  const list = availableLabRows("labPlan").filter(
    (r) => !r.reviewFor || tracked.some((p) => p.override === r),
  );
  for (const { m, review, override } of tracked) {
    if (!review || override) continue;
    list.push({
      labPlan: true,
      Дата: today(),
      Срок: review,
      Анализы: m.reviewName + " · " + m.name,
      Периодичность: "Через " + m.reviewDays + " дней после первого приёма",
      "Последняя сдача": "",
      "Источник / примечание": "Контроль по назначению · " + shortDate(review),
      reviewFor: m.id,
      originalReview: review,
    });
  }
  return list;
}
function examReminders(todayISO) {
  const dates = new Map();
  function add(date, title) {
    if (!dates.has(date)) dates.set(date, new Set());
    dates.get(date).add(title);
  }
  for (const row of examRows()) {
    if (
      row["Последняя сдача"] &&
      (!row.Срок || row["Последняя сдача"] >= row.Срок)
    )
      continue;
    add(row.Срок || "", row);
  }
  if (!dates.size) return;
  const panel = el("section");
  panel.className = "exam-reminders";
  const head = el("div", undefined, panel);
  el("h3", "Ближайшие обследования", head);
  btn(
    "Весь план",
    () => {
      go("lab","plan");
    },
    head,
  );
  const ordered = [...dates.keys()].filter(Boolean).sort();
  const next = ordered.filter((d) => d >= todayISO);
  const past = ordered.filter((d) => d < todayISO).reverse();
  const plural = new Intl.PluralRules("ru");
  function show(date, parent) {
    const days = (Date.parse(date) - Date.parse(todayISO)) / 86400000;
    const unit = { one: "день", few: "дня", many: "дней" }[
      plural.select(Math.abs(days))
    ];
    const label =
      days < 0
        ? -days + " " + unit + " назад"
        : days === 0
          ? "Сегодня"
          : days === 1
            ? "Завтра"
            : "Через " + days + " " + unit;
    const item = el("div", undefined, parent);
    item.className = "exam-date";
    const badge = el("strong", label, item);
    if (days === 0 || days === 1) badge.className = "exam-soon";
    el("small", "Ориентир · " + shortDate(date), item);
    for (const row of dates.get(date)) {
      el("p", row.Анализы, item);
      examActions(item, row, !data.lab.includes(row));
    }
  }
  function fold(title) {
    const details = el("details", undefined, panel);
    el("summary", title, details);
    return details;
  }
  const later = [];
  for (const [i, date] of next.entries()) {
    if (i === 0 || date<=scheduleOffset(todayISO,1))
      show(date, panel);
    else later.push(date);
  }
  if (later.length) {
    const more = fold("Следующие даты · " + later.length);
    for (const date of later) show(date, more);
  }
  if (past.length) {
    const previous = fold("Сверить прошедшие сроки · " + past.length);
    for (const date of past) show(date, previous);
  }
  if (dates.has("")) {
    const pending = fold("Уточнить дату · " + dates.get("").size);
    for (const row of dates.get("")) {
      el("p", row.Анализы, pending);
      examActions(pending, row);
    }
  }
}
const examTypes=["Анализы","Консультации","Исследования","Госпитализация"];
function examType(p){
  if(examTypes.includes(p.planType))return p.planType;
  return p.appointmentRef||/приём|консультаци/i.test(p.Анализы)?"Консультации":"Анализы";
}
function examTests(p){
  const list=p.planTests??(p.reviewFor?p.Анализы.split(" · ")[0].replace(" и ",","):p.Анализы);
  return [...new Set(list.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean))];
}
function examEvidence(p,points,docs){
  const currentDay=today();
  const tests=examTests(p),last=p["Последняя сдача"]||"";
  const hits=new Map();
  const names={"Креатинин":"Креатинин крови","Мочевина":"Мочевина крови","СРБ":"С-реактивный белок","СКФ":"Расчётная СКФ","РФ":"Ревматоидный фактор","ОАМ":"Общий анализ мочи","ОАК":"Общий анализ крови"};
  for(const t of tests){
    const terms=[t,names[t],...Object.keys(names).filter(k=>names[k]===t)].filter(Boolean).map(x=>x.toLowerCase());
    const fits=x=>typeof x==="string"&&terms.includes(x.trim().toLowerCase());
    const matches=[...points.filter(x=>fits(x.Показатель)&&
      (t.toLowerCase()!=="суточная протеинурия"||/^(мг|г)\/(сутки|сут|24 ч)\.?$/i.test(x.Единица))),
      ...docs.filter(x=>fits(x.Название))].filter(x=>x.Дата<=currentDay&&x.Дата>last&&x.Дата>=(p.planFrom||p.Дата));
    matches.sort((a,b)=>b.Дата.localeCompare(a.Дата));
    if(matches.length)hits.set(t,matches[0]);
  }
  return hits;
}
function examInfo(item,p,planned,docs,points){
  if(p.planQuestion)el("p","Уточнить у врача · "+p.planQuestion,item).className="exam-question";
  const sources=new Set((p.planSources||"").split("\n"));
  for(const d of docs)if(sources.has(keys.get(d)))btn("Открыть · "+d.Название+" · "+shortDate(d.Дата),()=>showLabDocument(d),item);
  const tests=examTests(p);
  if(!tests.length||examType(p)==="Консультации"||examType(p)==="Госпитализация")return;
  const hits=examEvidence(p,points,docs);
  const history=examEvidence({...p,planFrom:"1900-01-01","Последняя сдача":""},points,docs);
  let auto={};
  try{auto=JSON.parse(p.planAuto||"{}")||{}}catch{}
  const manual=new Map((p.planChecked||"").split("\n").filter(Boolean).map(row=>[row.slice(11),row.slice(0,10)]));
  for(const t of tests){
    if(manual.has(t))hits.set(t,{Дата:manual.get(t),manual:true});
    if(typeof auto[t]==="string"&&/^\d{4}-\d\d-\d\d$/.test(auto[t]))hits.set(t,{...(hits.get(t)?.Дата===auto[t]?hits.get(t):{}),Дата:auto[t],auto:true,manual:false});
  }
  if(p.autoFinished&&p.autoFinished===p["Последняя сдача"]){
    const info=el("details",undefined,item);
    el("summary","Зачтено с iPhone · "+shortDate(p.autoFinished),info);
    try{for(const [name,date] of Object.entries(JSON.parse(p.lastAutoTests)))el("p",name+" · "+shortDate(date),info)}catch{}
    if(!p.Срок)return;
  }
  const box=el("details",undefined,item);
  el("summary", "Результаты · "+hits.size+" из "+tests.length,box);
  el("small","Метка «авто» означает, что сервер засчитал результат с iPhone. Остальные совпадения проверьте по бланку.",box);
  for(const t of tests){
    const hit=hits.get(t),prior=history.get(t);
    el("p",(hit?"✓ ":"○ ")+t+(hit?" · "+shortDate(hit.Дата)+(hit.auto?" · авто":hit.manual?" · вручную":" · сверить"):prior?" · ранее "+shortDate(prior.Дата):" · нет совпадения"),box);
    if(!doctor&&data.lab.includes(p)&&(!hit||hit.manual)){
      btn(hit?"Снять отметку · "+t:"Отметить · "+t,()=>{
        const dialog=labDialog(t);
        const date=field(dialog,"Дата выполнения","date",hit?.Дата||today(),true);
        date.max=today();date.min=p.planFrom||p.Дата;
        if(p["Последняя сдача"]&&p["Последняя сдача"]>=date.min)date.min=nextExam(p["Последняя сдача"],"1d");
        btn(hit?"Снять отметку":"Сохранить отметку",()=>{
          if(!hit&&!date.reportValidity())return;
          dialog.close();
          commit(()=>{
            if(hit)manual.delete(t);else manual.set(t,date.value);
            p.planChecked=[...manual].map(([name,d])=>d+" "+name).join("\n");
          });
        },dialog);
      },box);
    }
    const source=hit||prior;
    if(source&&!source.manual){
      const linked=source.labDocument?[source]:docs.filter(d=>keys.get(d)===source.sourceDocument||labDocumentLinks(d).includes(keys.get(source)));
      for(const d of linked)btn((hit?"Бланк · ":"Предыдущий бланк · ")+d.Название,()=>showLabDocument(d),box);
    }
  }
  if(p.Срок)for(const q of planned){
    if(q===p||!q.Срок||Math.abs(Date.parse(p.Срок)-Date.parse(q.Срок))>7*86400000)continue;
    const base=t=>t.replace(/^ОАК с .*/,"ОАК").replace(/^ОАМ с .*/,"ОАМ");
    const common=examTests(q).filter(t=>tests.map(base).includes(base(t)));
    if(common.length)el("small","Также "+shortDate(q.Срок)+" · "+common.join(", "),item).className="exam-overlap";
  }
}
function examOptions(f,p){
  const label=el("label","Раздел плана",f),type=el("select",undefined,label);
  for(const name of examTypes)type.add(new Option(name,name));
  type.value=examType(p||{});
  const tests=field(f,"Состав · один показатель на строку","textarea",p?examTests(p).join("\n"):"");
  const question=field(f,"Уточнить у врача","text",p?.planQuestion||"");
  const from=field(f,"Искать результаты начиная с","date",p?.planFrom||p?.Дата||today());
  const box=el("details",undefined,f);
  el("summary","Документы с назначением",box);
  const selected=new Set((p?.planSources||"").split("\n").filter(Boolean));
  for(const d of availableLabRows("labDocument").sort((a,b)=>b.Дата.localeCompare(a.Дата))){
    const row=el("label",undefined,box),c=el("input",undefined,row),id=keys.get(d);
    c.type="checkbox";c.checked=selected.has(id);c.style.width="auto";
    c.onchange=()=>c.checked?selected.add(id):selected.delete(id);
    row.append(" "+shortDate(d.Дата)+" · "+d.Название);
  }
  return ()=>({planType:type.value,planTests:tests.value.trim()||f.querySelector("input").value.trim(),planQuestion:question.value.trim(),planSources:[...selected].join("\n"),planFrom:from.value});
}
function renderLabPlan() {
  const panel = el("details");
  panel.className = "exam-plan";
  el("summary", "План анализов и консультаций", panel);
  const planned = examRows();
  btn("Добавить пункт плана", () => editLabPlan(), panel);
  const docs=availableLabRows("labDocument"),points=availableLabRows("labMeasure");
  const filters=el("div",undefined,panel);
  filters.className="plan-filters";
  let selectedType=restoring?.plan || "Все";
  filters.getViewFilters=()=>selectedType;
  const cards=[];
  for(const type of ["Все",...examTypes]){
    const count=planned.filter(p=>type==="Все"||type===examType(p)).length;
    const b=btn(type+" · "+count,()=>{
      selectedType=type;
      for(const child of filters.children)child.setAttribute("aria-pressed",String(child===b));
      for(const [card,row] of cards)card.hidden=type!=="Все"&&type!==examType(row);
    },filters);
    b.setAttribute("aria-pressed",String(type===selectedType));
  }
  for (const p of planned.sort((a, b) =>
    (a["Срок"] || "9999").localeCompare(b["Срок"] || "9999"),
  )) {
    const item = el("article", undefined, panel);
    markDestination(item,p)
    cards.push([item,p]);
    item.hidden=selectedType!=="Все" && selectedType!==examType(p);
    el("small",examType(p)+(p.Срок&&p.Срок<today()?" · Сверить срок":p.Срок?"":p["Последняя сдача"]?" · Выполнено":" · Без даты"),item).className="plan-kind";
    const reviewMed=p.reviewFor&&data.meds.find(m=>m.id===p.reviewFor);
    el("strong", reviewMed ? reviewMed.name+" · "+reviewMed.reviewName+(p.Срок?" — "+shortDate(p.Срок):"") : p["Анализы"], item);
    el(
      "p",
      [
        p["Срок"] && !reviewMed ? "Ориентир — " + shortDate(p["Срок"]) : "",
        p["Периодичность"],
      ]
        .filter(Boolean)
        .join(" · "),
      item,
    );
    if (p["Последняя сдача"])
      el(
        "small",
        (examType(p)==="Консультации"?"Последний приём — ":"Последний результат — ") + shortDate(p["Последняя сдача"]),
        item,
      );
    if (p["Источник / примечание"]) el("p", p["Источник / примечание"], item);
    if (p.previousDue)
      el("small", "Перенесено с " + shortDate(p.previousDue), item);
    if (p.examDates)
      el(
        "p",
        (examType(p)==="Консультации"?"Посещения · ":"Сдано · ") + p.examDates.split("\n").map(shortDate).join(", "),
        item,
      );
    if (p.repeatRule)
      el(
        "p",
        p.repeatRule === "none"
          ? "Без автоповтора"
          : "Автоповтор · " +
              p.repeatRule.slice(0, -1) +
              " " +
              { d: "дн.", w: "нед.", m: "мес." }[p.repeatRule.slice(-1)],
        item,
      );
    examInfo(item,p,planned,docs,points);
    examActions(item, p, !data.lab.includes(p));
    if (data.lab.includes(p))
      btn("Изменить пункт плана", () => editLabPlan(p), item);
  }
}
function editLabPlan(previous) {
  dirty = true;
  main.replaceChildren();
  el(
    "h2",
    previous ? "Изменить пункт плана" : "Добавить пункт плана",
  ).className = "screen-title";
  focusScreen();
  const f = el("form");
  const inputs = labPlanFields.map(([name, type, value, required]) =>
    field(f, name, type, previous?.[name] ?? value, required),
  );
  const options=examOptions(f,previous);
  const b = el("button", "Сохранить пункт плана", f);
  b.type = "submit";
  b.className = "primary";
  f.onsubmit = (event) => {
    event.preventDefault();
    const values = Object.fromEntries(
      labPlanFields.map(([name], i) => [name, inputs[i].value.trim()]),
    );
    if (!values["Анализы"]) return;
    Object.assign(values,options());
    if(previous&&(previous["Последняя сдача"]!==values["Последняя сдача"]||previous.planTests!==values.planTests||previous.planFrom!==values.planFrom))values.planAuto="";
    if(previous&&previous["Последняя сдача"]!==values["Последняя сдача"])values.planChecked="";
    if(!previous||previous.Периодичность!==values.Периодичность) values.repeatRule=repeatRule(values);
    if(values["Последняя сдача"]&&!values.Срок&&(!previous||previous["Последняя сдача"]!==values["Последняя сдача"]||previous.Периодичность!==values.Периодичность))values.Срок=nextExam(values["Последняя сдача"],repeatRule(values));
    commit(() =>
      previous
        ? Object.assign(
            previous,
            previous.Периодичность !== values.Периодичность
              ? { repeatRule: "" }
              : {},
            values,
          )
        : data.lab.push({ ...values, labPlan: true, Дата: today() }),
    );
  };
  cancelForm(f, () => {
    render();
    focusScreen();
  });
}
function availableLabRows(marker) {
  const conflicts = new Set(rows.filter(blocked).map((r) => r.key));
  return data.lab.filter(
    (r) => r[marker] === true && !conflicts.has(keys.get(r)),
  );
}
const labDocumentLinks = (doc) =>
  doc["Связи"] ? doc["Связи"].split("\n") : [];
function renderLabDocuments() {
  const section = el("details");
  const documents = availableLabRows("labDocument").filter(
    (doc) => !doc.therapyDocument && !doc.reportDocument,
  );
  el("summary", "Бланки результатов · " + documents.length, section);
  btn("Загрузить фото или PDF", () => labDocumentForm(), section).className =
    "primary";
  for (const doc of documents.sort((a, b) =>
    b["Дата"].localeCompare(a["Дата"]),
  )) {
    btn(
      shortDate(doc["Дата"]) + " · " + doc["Название"],
      () => showLabDocument(doc),
      section,
    ).className = "doc-list-button";
  }
}
function labDocumentForm(point) {
  const report = !!point && !point.labMeasure;
  dirty = true;
  main.replaceChildren();
  el(
    "h2",
    report ? "Документ к записи" : "Загрузить бланк результата",
  ).className = "screen-title";
  focusScreen();
  const f = el("form");
  const date = field(
    f,
    report ? "Дата документа" : "Дата анализа",
    "date",
    point?.["Дата"] ?? today(),
    true,
  );
  const title = field(
    f,
    "Название обследования",
    "text",
    point?.["Показатель"] ?? point?.["Обследование / врач"] ?? "",
    true,
  );
  const lab = field(f, "Лаборатория или организация", "text", "");
  const summary = field(f, "Краткое описание", "text");
  summary.maxLength = 300;
  const input = field(f, "Фото или PDF", "file", "", true);
  input.accept = "application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png";
  el("small", "PDF, JPEG или PNG, до 12 МБ.", f);
  const b = el("button", "Сохранить бланк", f);
  b.type = "submit";
  b.className = "primary";
  f.onsubmit = async (event) => {
    event.preventDefault();
    const file = input.files[0];
    if (!file || !title.value.trim()) return;
    b.disabled = true;
    try {
      const extension = file.name.split(".").at(-1).toLowerCase();
      const mime =
        file.type ||
        (extension === "jpeg" || extension === "jpg"
          ? "image/jpeg"
          : extension === "png"
            ? "image/png"
            : extension === "pdf"
              ? "application/pdf"
              : "");
      check(Object.hasOwn(labMime, mime) && file.size <= labDocumentLimit);
      const bytes = checkLabDocument(
        new Uint8Array(await file.arrayBuffer()),
        mime,
      );
      if (!f.isConnected) return;
      const link = point ? keys.get(point) : "";
      const value = {
        labDocument: true,
        Дата: date.value,
        "Тип даты": report ? "Дата документа" : "Дата анализа",
        ...(report ? { reportDocument: true } : {}),
        Название: title.value.trim(),
        Организация: lab.value.trim(),
        "Имя файла": file.name,
        Описание: summary.value.trim(),
        Связи: link ?? "",
        fileMime: mime,
        fileData: encodeLabDocument(bytes),
      };
      const owner=db;
      b.textContent="Проверяю документ…";
      const hash=await sha(bytes);
      const old=rows.find(r=>r.value?.labDocument&&r.value.fileData===value.fileData);
      const captured=rows; const doc=old?.value||await enrichFile(file,value,captured.filter(r=>!blocked(r)));
      if(!f.isConnected||db!==owner)return;
      if(old&&!link){alert("Этот файл уже сохранён в документах.");return;}
      await saveChanges(async(target,base)=>{
        if(base!==captured)throw Error("stale"); const row=base.find(r=>r.value?.labDocument&&r.value.fileData===value.fileData);
        const key=row?.key||"lab:file_"+hash;
        if(base.some(r=>r.key===key&&(!r.value||blocked(r)||r.value.fileData!==value.fileData)))throw Error("stale");
        const refs=base.filter(r=>!blocked(r)&&r.value?.phoneDigest===hash&&r.key.startsWith("lab:")).map(r=>r.key);
        if(link)refs.push(link);
        const writes=sourceChanges(base,key,row?.value||doc,refs);
        if(writes.length)await target.put(writes,base);
      });
    } catch {
      alert("Не удалось прочитать бланк. Проверьте формат и размер файла.");
    } finally {
      b.textContent="Сохранить бланк"; b.disabled=false;
    }
  };
  cancelForm(f, () => {
    render();
    focusScreen();
  });
}
function labDialog(title) {
  const dialog = el("dialog", undefined, main);
  dialog.className = "lab-document";
  const h = el("h3", title, dialog);
  h.id = "lab-document-heading";
  dialog.setAttribute("aria-labelledby", h.id);
  btn("Закрыть", () => dialog.close(), dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  return dialog;
}
function replaceDocument(doc) {
  const owner = db, key = keys.get(doc);
  if (doctor || !owner || !key || busy) return;
  const dialog = labDialog("Замена файла");
  el("strong", shortDate(doc.Дата) + " · " + doc.Название, dialog);
  el("p", doc["Имя файла"], dialog);
  el("p", "Дата, описание и все ссылки сохранятся. Новый файл увидят и читатели с доступом к дневнику.", dialog);
  const input = field(dialog, "Новый файл", "file");
  input.accept = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
  const status = el("p", "PDF, JPEG или PNG до 12 МБ", dialog);
  status.setAttribute("role", "status");
  let next;
  const save = btn("Подтвердить замену", async () => {
    if (!next || doctor || owner !== db || busy || !dialog.open) return;
    const value = next;
    dialog.close();
    await saveChanges(async (target, base) => {
      const row = base.find(r => r.key === key);
      if (target !== owner || !row || blocked(row) || !same(row.value, doc))
        throw Error("stale");
      await target.put([change(row, key, value)], base);
    });
  }, dialog);
  save.disabled = true;
  input.onchange = async () => {
    next = null;
    save.disabled = true;
    const file = input.files[0];
    if (!file) return;
    status.textContent = "Проверяю файл…";
    try {
      check(file.size > 0 && file.size <= labDocumentLimit);
      const ext = file.name.split(".").pop().toLowerCase();
      const mime = Object.keys(labMime).find(m => labMime[m] === (ext === "jpeg" ? "jpg" : ext));
      const bytes = checkLabDocument(new Uint8Array(await file.arrayBuffer()), mime);
      if (!dialog.open || input.files[0] !== file) return;
      if (mime === "application/pdf")
        check(new TextDecoder().decode(bytes.slice(-2048)).includes("%%EOF"));
      const fileData = encodeLabDocument(bytes);
      if (data.lab.some(v => v.labDocument && v.fileData === fileData)) {
        status.textContent = "Этот файл уже есть в дневнике.";
        return;
      }
      next = { ...doc, fileMime: mime, fileData, "Имя файла": file.name };
      status.textContent = "Новый файл · " + file.name;
      save.disabled = false;
    } catch {
      if (input.files[0] === file)
        status.textContent = "Проверьте файл. Нужен PDF, JPEG или PNG до 12 МБ.";
    }
  };
}
async function showLabDocument(doc) {
  const dialog = labDialog(doc["Название"]);
  el(
    "p",
    [
      shortDate(doc["Дата"]),
      doc["Тип даты"],
      doc["Организация"] || "Организация не указана",
    ]
      .filter(Boolean)
      .join(" · "),
    dialog,
  );
  if(sharedFiles.has(doc)){
    const status=el("p","Загружаю файл…",dialog);
    status.role="status";
    const active=()=>dialog.isConnected&&dialog.open;
    try{
      doc=await resolveDocument(doc,active);
      if(!active())return;
      status.remove();
    }catch{
      if(active()){
        status.textContent="Не удалось загрузить файл. Проверьте связь и доступ к дневнику.";
        btn("Повторить",()=>{dialog.close();showLabDocument(doc)},dialog);
      }
      return;
    }
  }
  if (doc.fileMime.startsWith("image/")) {
    const image = el("img", undefined, dialog);
    image.alt = "Бланк результата";
    image.src = "data:" + doc.fileMime + ";base64," + doc.fileData;
  }
  const url = URL.createObjectURL(
    new Blob([labDocumentBytes(doc)], { type: doc.fileMime }),
  );
  labObjectUrls.add(url);
  const open = el(
    "a",
    doc.fileMime === "application/pdf" ? "Открыть PDF" : "Открыть фото",
    dialog,
  );
  open.href = url;
  open.target = "_blank";
  open.rel = "noopener noreferrer";
  const save = el("a", "Скачать файл", dialog);
  save.href = url;
  save.download = doc["Имя файла"];
  setTimeout(() => {
    URL.revokeObjectURL(url);
    labObjectUrls.delete(url);
  }, 300000);
}
function showLabSources(point, documents, report = false) {
  if (!report && documents.length === 1) {
    showLabDocument(documents[0]);
    return;
  }
  const dialog = labDialog(
    (point["Показатель"] || point["Обследование / врач"]) +
      " · " +
      shortDate(point["Дата"]),
  );
  const target = db;
  if (!doctor && !local && !expired && auth && target && /^[a-f0-9]{64}$/.test(point.phoneDigest)) {
    const active = () => db === target && !doctor && !local && !expired;
    const ext = ["jpg", "png"].includes(point.phoneExt) ? point.phoneExt : "pdf";
    btn("Скачать оригинал с iPhone · " + ext.toUpperCase(), () => run(async () => {
      check(active());
      const mime = Object.keys(labMime).find((m) => labMime[m] === ext);
      const bytes = await cloud(target.owner, auth, active).downloadLab(point.phoneDigest, mime);
      check(active());
      download("IgA-" + point["Дата"] + "." + ext, bytes, mime);
      return false;
    }), dialog);
  } else if (!report && !documents.length)
    el("p", "Бланк к этой точке ещё не прикреплён.", dialog);
  for (const doc of documents)
    btn(
      doc["Название"],
      () => {
        dialog.close();
        showLabDocument(doc);
      },
      dialog,
    );
  btn(
    "Загрузить фото или PDF",
    () => {
      dialog.close();
      labDocumentForm(point);
    },
    dialog,
  );
  const existing = availableLabRows("labDocument").filter(
    (doc) => !documents.includes(doc),
  );
  if (existing.length) {
    const label = el("label", "Выбрать ранее загруженный бланк", dialog);
    const select = el("select", undefined, label);
    el("option", "Выберите бланк", select).value = "";
    existing.forEach(
      (doc, i) =>
        (el(
          "option",
          shortDate(doc["Дата"]) + " · " + doc["Название"],
          select,
        ).value = String(i)),
    );
    btn(
      report ? "Связать с записью" : "Связать с точкой",
      () => {
        if (select.value === "") return;
        const doc = existing[Number(select.value)];
        const key = keys.get(point);
        if (!doc || !key) return;
        dialog.close();
        commit(() => {
          for(const r of relatedSources(rows,[key],keys.get(doc))){
            const rx=data.lab.find(x=>keys.get(x)===r.key);
            if(rx&&!blocked(r))rx.sources=joined(rx.sources,keys.get(doc));
          }
          doc["Связи"] = [...new Set([...labDocumentLinks(doc), key])].join(
            "\n",
          );
        });
      },
      dialog,
    );
  }
}
function referenceFor(r, documents, catalog) {
  if (r["Норма от"] || r["Норма до"]) {
    return [
      r["Норма от"] ? Number(r["Норма от"]) : null,
      r["Норма до"] ? Number(r["Норма до"]) : null,
      r.strictUpper === true,
    ];
  }
  const matches = documents
    .map((doc) =>
      catalog.get(JSON.stringify([keys.get(doc), labSeriesKey(r), r["Дата"]])),
    )
    .filter(Boolean);
  return matches.length &&
    matches.every((x) => JSON.stringify(x) === JSON.stringify(matches[0]))
    ? matches[0]
    : null;
}
function pointReference(r, documents, pointMap, fallback) {
  if (r["Норма от"] || r["Норма до"]) return fallback;
  const item = pointMap.get(keys.get(r));
  if (!item) return fallback;
  const [, series, date, source, lo, hi, strict, note, type, low, high] = item;
  if (series !== labSeriesKey(r) || date !== r.Дата ||
      !(source === r.phoneDigest || documents.some(d => keys.get(d) === source))) return fallback;
  if (type === "numeric") {
    if (![lo,hi].every(n => n === null || Number.isFinite(n)) ||
        (lo === null && hi === null) || (lo !== null && hi !== null && lo >= hi)) return fallback;
    if (fallback && (lo !== fallback[0] || hi !== fallback[1] || !!strict !== fallback[2])) return fallback;
    return [lo,hi,strict === true,note,type];
  }
  if (fallback || low !== r.Значение || high !== (r["Верхняя граница"] || "")) return fallback;
  if (type === "absence" && ["Отрицательно","Отсутствуют"].includes(note)) return [null,null,false,note,type];
  return type === "note" ? [null,null,false,note,type] : fallback;
}
const deviations = {
  high:{label:"🔴 Выше нормы", color:"--guide-out"},
  low:{label:"🔵 Ниже нормы", color:"--lab-low"},
  both:{label:"🟣 За обеими границами", color:"--accent"},
};
function labDeviation(r,ref) {
  if (labStatus(r,ref) !== "Отклонения") return null;
  const low = ref[4] !== "absence" && ref[0] !== null && Number(r.Значение) < ref[0];
  const top = Number(r["Верхняя граница"] || r.Значение);
  const high = ref[4] === "absence" || (ref[1] !== null && (ref[2] ? top >= ref[1] : top > ref[1]));
  const kind = low ? (high ? "both" : "low") : "high";
  const result = {kind,...deviations[kind],percent:null};
  const limit = low ? ref[0] : ref[1];
  const value = low ? Number(r.Значение) : top;
  const percent = Math.abs(value-limit)/Math.abs(limit)*100;
  if (kind === "both" || ref[4] === "absence" || !limit || !Number.isFinite(percent)) {
    result.label += " · % недоступен";
  } else if (percent === 0) {
    result.percent = 0;
    result.label = "🔴 На исключённой границе · 0 %";
  } else {
    result.percent = percent;
    result.label += " на " + (percent < 0.1 ? "< 0,1" : percent.toLocaleString("ru-RU",{maximumFractionDigits:1})) + " %";
  }
  return result;
}
function labStatus(r, ref) {
  if (ref?.[4] === "note") return "Без нормы";
  if (ref?.[4] === "absence") return Number(r["Верхняя граница"] || r.Значение) > 0 ? "Отклонения" : "В норме";
  if (!ref) return "Без нормы";
  const [lo, hi, strict] = ref;
  return (lo !== null && Number(r["Значение"]) < lo) ||
    (hi !== null &&
      (strict
        ? Number(r["Верхняя граница"] || r["Значение"]) >= hi
        : Number(r["Верхняя граница"] || r["Значение"]) > hi))
    ? "Отклонения"
    : "В норме";
}
function referenceText(ref) {
  if (ref?.[4] === "absence") return "Норма по бланку — " + ref[3].toLowerCase();
  if (ref?.[4] === "note") return ref[3];
  if (!ref) return "Норма не указана";
  const [lo, hi, strict] = ref;
  return (
    "Норма " +
    (lo === null ? "" : "от " + labNumber.format(lo) + " ") +
    (hi === null ? "" : (strict ? "< " : "до ") + labNumber.format(hi)) + (ref[3] ? " · " + ref[3] : "")
  );
}
const labFields = [
  ["Дата", "date", "", true],
  ["Показатель", "text", "", true],
  ["Значение", "number", "", true],
  ["Верхняя граница", "number", ""],
  ["Норма от", "number", ""],
  ["Норма до", "number", ""],
  ["Единица", "text", ""],
  ["Группа", "text", ""],
  ["Источник / примечание", "text", ""],
];
function editLabResult(template, editing = false) {
  dirty = true;
  main.replaceChildren();
  el(
    "h2",
    editing ? "Изменить результат" : "Добавить результат анализа",
  ).className = "screen-title";
  focusScreen();
  const f = el("form");
  const inputs = labFields.map(([name, type, empty, required]) =>
    field(
      f,
      name,
      type,
      template?.[name] ?? (name === "Дата" ? today() : empty),
      required,
    ),
  );
  el(
    "small",
    "Если в бланке указан диапазон, введите нижнее число в «Значение», верхнее — в «Верхняя граница».",
    f,
  );
  el(
    "small",
    "Норму укажите по этому бланку в тех же единицах. Можно заполнить только одну границу. Пустые поля используют доступный диапазон из источника.",
    f,
  );
  const strict = field(f, "Верхний предел нормы строгий (<)", "checkbox");
  strict.checked = template?.strictUpper === true;
  const save = el("button", "Сохранить результат", f);
  save.className = "primary";
  save.type = "submit";
  f.onsubmit = (event) => {
    event.preventDefault();
    const result = Object.fromEntries(
      labFields.map(([name], i) => [name, inputs[i].value.trim()]),
    );
    for (const name of ["Значение", "Верхняя граница"])
      if (result[name] && Number.isFinite(Number(result[name])))
        result[name] = String(Number(result[name]));
    if (
      !result["Показатель"] ||
      !result["Значение"] ||
      (result["Верхняя граница"] &&
        Number(result["Верхняя граница"]) < Number(result["Значение"]))
    ) {
      alert("Проверьте название показателя и порядок границ диапазона.");
      return;
    }
    if (
      (strict.checked && !result["Норма до"]) ||
      (result["Норма от"] &&
        result["Норма до"] &&
        Number(result["Норма от"]) >= Number(result["Норма до"]))
    ) {
      alert(
        "Проверьте границы нормы. Верхний предел должен быть больше нижнего.",
      );
      return;
    }
    result.strictUpper = strict.checked;
    result.labMeasure = true;
    labMetric = labSeriesKey(result);
    commit(() =>
      editing ? Object.assign(template, result) : data.lab.push(result),
    );
  };
  cancelForm(f, () => {
    render();
    focusScreen();
  });
}
const labSeriesKey = (r) => JSON.stringify([r["Показатель"], r["Единица"]]);
const labNumber = new Intl.NumberFormat("ru", { maximumFractionDigits: 6 });
function guideComparison(r, guide) {
  if (!guide || !guide.slice(0,2).some(Number.isFinite)) return null;
  const [lo,hi,caption] = guide;
  const a = Number(r.Значение), b = Number(r["Верхняя граница"] || r.Значение);
  const neutral = {label:"⚪ Только ориентир", color:"--guide-neutral", kind:"neutral",percent:null};
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return neutral;
  // Historical guides store the comparison rule in the source caption.
  if (lo === null && /среднее/i.test(caption))
    return {...neutral,label:"⚪ " + (b < hi ? "Ниже среднего" : a > hi ? "Выше среднего" : "На уровне среднего")};
  const strict = /менее\s+\d/i.test(caption);
  if (lo === null && !strict) return neutral;
  const deviation = labDeviation(r,[lo,hi,strict]);
  if (deviation) return {
    ...deviation,
    label:deviation.label.replace("нормы","ориентира")
  };
  return {label:"🟢 В пределах · 0 %",color:"--lab-normal",kind:"inside",percent:0};
}
function renderLabTrends() {
  const panel = el("section");
  panel.className = "lab-trends";
  el("h3", "Динамика показателей", panel);
  const all = data.lab.filter((r) => r.labMeasure === true);
  const disputed = new Set(rows.filter(blocked).map((r) => r.key));
  const series = new Map();
  const docsByPoint = new Map();
  const documents = availableLabRows("labDocument");
  for (const document of documents)
    for (const key of labDocumentLinks(document)) {
      if (!docsByPoint.has(key)) docsByPoint.set(key, []);
      docsByPoint.get(key).push(document);
    }
  const byKey = new Map(documents.map((doc) => [keys.get(doc), doc]));
  for (const point of all) {
    if (!point.sourceDocument) continue;
    const doc = byKey.get(point.sourceDocument);
    const key = keys.get(point);
    const linked = docsByPoint.get(key) ?? [];
    if (doc && !linked.includes(doc)) docsByPoint.set(key, [...linked, doc]);
  }
  const openSource = (point) =>
    showLabSources(point, docsByPoint.get(keys.get(point)) ?? []);
  const observations = data.lab.filter(r => r.labObservation === true && !disputed.has(keys.get(r)))
    .sort((a,b) => String(b.Дата).localeCompare(String(a.Дата)));
  if (observations.length) {
    const box = el("details", "", panel);
    el("summary", "ОАМ · качественные результаты", box);
    const select = el("select", "", box);
    select.setAttribute("aria-label", "Качественный показатель мочи");
    for (const name of [...new Set(observations.map(r => r.Показатель))].sort())
      select.add(new Option(name, name));
    const history = el("div", "", box);
    select.onchange = () => {
      history.replaceChildren();
      for (const point of observations.filter(r => r.Показатель === select.value))
        btn(String(point.Дата).split("-").reverse().join(".") + " · " + point.Значение, () => openSource(point), history);
    };
    select.onchange();
  }
  for (const r of all) {
    if (disputed.has(keys.get(r))) continue;
    const key = labSeriesKey(r);
    if (!series.has(key)) series.set(key, []);
    series.get(key).push(r);
  }
  if (
    all.length >
    [...series.values()].reduce((n, entries) => n + entries.length, 0)
  )
    el(
      "p",
      "Результаты с конфликтами доступны для сверки в разделе «Облако».",
      panel,
    );
  let template;
  btn("Добавить результат", () => editLabResult(template), panel);
  if (!series.size) {
    el("p", "Нет числовых результатов для графика.", panel);
    return;
  }
  const catalog = new Map(), pointMap = new Map(), guides = new Map(), overlays = new Map();
  for (const pack of availableLabRows("labReference")) {
    try {
      for (const [id,key,date,lo,hi,caption,title,url] of JSON.parse(pack.guides || "[]")) {
        if (![id,key,date,caption,title,url].every(x=>typeof x==="string" && x) ||
            ![lo,hi].every(x=>x===null || Number.isFinite(x)) ||
            (lo!==null && hi!==null && lo>=hi) || !/^https:\/\/[a-z0-9.-]+\//i.test(url)) continue;
        guides.set(JSON.stringify([id,key,date]),[lo,hi,caption,title,url]);
      }
      for (const row of JSON.parse(pack.pointRefs || "[]")) {
        if (!Array.isArray(row) || row.length !== 11 || typeof row[3] !== "string" || !row[3] || typeof row[7] !== "string") continue;
        pointMap.set(row[0],pointMap.has(row[0]) ? null : row);
      }
      for (const [doc, key, date, lo, hi, strict] of JSON.parse(pack.ranges)) {
        if (
          [lo, hi].every((v) => v === null || Number.isFinite(v)) &&
          (lo !== null || hi !== null) &&
          (lo === null || hi === null || lo < hi)
        )
          catalog.set(JSON.stringify([doc, key, date]), [
            lo,
            hi,
            strict === true,
          ]);
      }
    } catch {
      continue;
    }
  }
  const refs = new Map();
  for (const entries of series.values()) {
    entries.sort((a, b) => a["Дата"].localeCompare(b["Дата"]));
    for (const r of entries) {
      const linked = docsByPoint.get(keys.get(r)) || [];
      refs.set(r, pointReference(r, linked, pointMap, referenceFor(r, linked, catalog)));
      const guide = guides.get(JSON.stringify([keys.get(r),labSeriesKey(r),r.Дата]));
      if (guide && (!refs.get(r) || refs.get(r)[4]==="note")) overlays.set(r,guide);
    }
  }
  const search = field(panel, "Поиск показателя", "search");
  search.placeholder = "Название, группа или единица";
  const filters = el("div", undefined, panel);
  filters.className = "lab-filters";
  let guideMode = "";
  const subfilters = el("div", undefined, panel);
  subfilters.className = "guide-filters";
  subfilters.setAttribute("role","group");
  subfilters.setAttribute("aria-label","Сравнение со справочными значениями");
  const guideButtons = [["inside","🟢 В пределах"],["high","🔴 Выше ориентира"],["low","🔵 Ниже ориентира"],["both",deviations.both.label],["neutral","⚪ Без оценки"]].map(([kind,title]) => {
    const button = btn(title, () => {
      const filter = button.dataset.kind;
      guideMode = guideMode === filter ? "" : filter;
      refresh();
    }, subfilters);
    return {kind,title,button};
  });
  const count = el("small", undefined, panel);
  count.setAttribute("aria-live", "polite");
  const sortBox = el("div",undefined,panel);
  const order = el("select",undefined,el("label","Сортировка отклонений",sortBox));
  order.add(new Option("Сначала наибольшие","desc"));
  order.add(new Option("Сначала наименьшие","asc"));
  order.add(new Option("По группам","groups"));
  const sortHint = el("small","",sortBox);
  order.onchange = () => { labMetric = ""; refresh(); };
  let mode = "Все";
  const tabs = ["Все", "В норме", "Отклонения", "Со справочной нормой", "Без нормы"].map((name) => {
    const button = btn(
      name,
      () => {
        mode = name;
        guideMode = "";
        refresh();
      },
      filters,
    );
    return { name, button };
  });
  const label = el("label", "Показатель", panel);
  const select = el("select", undefined, label);
  const normalize = (x) => x.toLowerCase().replaceAll("ё", "е").trim();
  const visibleSeries = new Map();
  function refresh() {
    const custom = picker.value === "custom";
    dates.hidden = !custom;
    if (!from.dataset.initialized) {
      from.value = [...series.values()].map(items=>items[0].Дата).sort()[0];
      to.value = today();
      from.dataset.initialized = "1";
    }
    const end = custom ? to.value : today();
    const start = custom ? from.value : picker.value === "all" ? "" :
      new Date(Date.parse(end+"T00:00:00Z")-(Number(picker.value)-1)*86400000).toISOString().slice(0,10);
    const invalid = custom && (!start || !end || start > end);
    visibleSeries.clear();
    for (const [key, records] of series) {
      const matching = picker.value === "all" ? records :
        records.filter(p => !invalid && p.Дата >= start && p.Дата <= end);
      if (matching.length) visibleSeries.set(key, matching);
    }
    range.textContent = invalid ? "Укажите обе даты. Начало периода должно быть не позже окончания." :
      (start ? shortDate(start)+" — "+shortDate(end)+" · " : "")+"Показателей за период — "+visibleSeries.size;
    const words = [normalize(search.value)];
    const counts = new Map(tabs.map((t) => [t.name, 0]));
    const totals = {inside:0,neutral:0,high:0,low:0,both:0};
    select.replaceChildren();
    const groups = new Map();
    const ranked = [];
    sortBox.hidden = mode !== "Отклонения" && mode !== "Со справочной нормой";
    sortHint.textContent = mode === "Со справочной нормой"
      ? "Процент от пересечённой справочной границы. В пределах диапазона — 0 %. Сравнение со средним показываем отдельно, без процента."
      : "Процент от нарушенной границы нормы. Для диапазона берём крайнее значение. При нулевой или текстовой норме и выходе за обе границы процент недоступен.";
    for (const [key, entries] of visibleSeries) {
      const r = entries.at(-1),
        group = r["Группа"] || "Другие показатели";
      const title =
        r["Показатель"] + (r["Единица"] ? " · " + r["Единица"] : "");
      const hay = normalize(title + " " + group);
      if (!words.every((w) => hay.includes(w))) continue;
      const lab = labStatus(r, refs.get(r));
      const status = lab === "Без нормы" && overlays.get(r)?.slice(0, 2).some(Number.isFinite)
        ? "Со справочной нормой" : lab;
      counts.set("Все", counts.get("Все") + 1);
      counts.set(status, counts.get(status) + 1);
      if (mode !== "Все" && status !== mode) continue;
      const comparison = mode === "Отклонения" ? labDeviation(r,refs.get(r)) : guideComparison(r,overlays.get(r));
      if (comparison) totals[comparison.kind]++;
      if (guideMode && comparison?.kind !== guideMode) continue;
      if (!sortBox.hidden && order.value !== "groups") {
        ranked.push({key,title,comparison});
        continue;
      }
      if (!groups.has(group)) {
        const g = el("optgroup", undefined, select);
        g.label = group;
        groups.set(group, g);
      }
      el("option", comparison ? comparison.label+" · "+title : title, groups.get(group)).value = key;
    }
    if (ranked.length) {
      const direction = order.value === "asc" ? 1 : -1;
      ranked.sort((a,b) => {
        const x = a.comparison.percent, y = b.comparison.percent;
        return Number(x === null)-Number(y === null) ||
          direction*(x-y) || a.title.localeCompare(b.title,"ru");
      });
      const group = el("optgroup",undefined,select);
      group.label = order.selectedOptions[0].text;
      for (const row of ranked)
        el("option",row.comparison.label+" · "+row.title,group).value = row.key;
    }
    for (const { name, button } of tabs) {
      button.textContent = name + " · " + counts.get(name);
      button.setAttribute("aria-pressed", String(mode === name));
    }
    const empty = !select.options.length;
    count.textContent = empty
      ? (invalid ? "" : !visibleSeries.size ? "За этот период измерений нет. Выберите другие даты." : "Ничего не найдено. Измените запрос или фильтр.")
      : "По последнему результату за период. Справочные значения служат для сравнения и не определяют отклонения.";
    const byDirection = mode === "Отклонения";
    subfilters.hidden = !byDirection && mode !== "Со справочной нормой";
    if (!subfilters.hidden) {
      subfilters.setAttribute("aria-label",byDirection ? "Направление отклонения" : "Сравнение со справочными значениями");
      for (const entry of guideButtons) {
        const {button,kind} = entry;
        const title = byDirection ? deviations[kind]?.label : entry.title;
        button.dataset.kind = kind;
        button.hidden = !title || (kind === "both" && !totals.both && guideMode !== kind);
        if (button.hidden) continue;
        button.textContent = title+" · "+totals[kind];
        button.setAttribute("aria-pressed", String(guideMode === kind));
        button.disabled = !totals[kind] && guideMode !== kind;
      }
      if (!empty) count.textContent = "По последнему результату за период. " +
        (guideMode ? "Нажмите выбранный счётчик ещё раз, чтобы снять фильтр." : "Выберите цветной счётчик для фильтрации.");
    }
    for (const elem of [label, chart, summary, details, legend])
      elem.hidden = empty;
    if (empty) {
      info.hidden = true;
      list.replaceChildren();
      summary.textContent = "";
      template = undefined;
      return;
    }
    if ([...select.options].some((o) => o.value === labMetric))
      select.value = labMetric;
    update();
  }
  const period = el("div", "", panel);
  period.className = "lab-period";
  const picker = el("select", "", el("label", "Период графика", period));
  for (const [value,title] of [["all","За всё время"],["7","За неделю"],["30","За месяц (30 дней)"],["365","За год (365 дней)"],["custom","Выбрать даты"]])
    picker.add(new Option(title,value));
  panel.insertBefore(period,search.parentElement);
  const dates = el("div", "", period);
  dates.className = "lab-dates";
  const from = field(dates,"С даты","date");
  const to = field(dates,"По дату включительно","date");
  const range = el("small","",period);
  range.setAttribute("aria-live","polite");
  picker.onchange = from.onchange = to.onchange = refresh;
  const legend = el("small", undefined, panel);
  legend.className = "lab-legend";
  const chart = el("canvas", undefined, panel);
  chart.width = 600;
  chart.height = 240;
  chart.setAttribute("aria-hidden", "true");
  chart.className = "chart-drilldown";
  const summary = el("p", undefined, panel);
  summary.setAttribute("aria-live", "polite");
  const info = el("aside","",panel);
  info.style.cssText="border-inline-start:3px solid #9371db;padding:0 12px;margin:12px 0;overflow-wrap:anywhere";
  function describe(box,g) {
    el("strong",g[1]===null ? "Как читать результат" : "Пунктир фиолетового цвета · ориентир",box);
    el("div",g[2],box);
    const link = el("a",g[3]+" ↗",box);
    Object.assign(link,{href:g[4],target:"_blank",rel:"noopener noreferrer",referrerPolicy:"no-referrer"});
    link.style.color="inherit";
  }
  const details = el("details", undefined, panel);
  el("summary", "Точные значения и источники", details);
  const list = el("ul", undefined, details);
  let points, positions;
  const format = (r) =>
    shortDate(r["Дата"]) +
    " · " +
    r["Значение"].replace(".", ",") +
    (r["Верхняя граница"] ? "–" + r["Верхняя граница"].replace(".", ",") : "") +
    (r["Единица"] ? " " + r["Единица"] : "");
  function show(point) {
    const ref = refs.get(point);
    const comparison = labDeviation(point,ref) || guideComparison(point,overlays.get(point));
    summary.style.color = comparison ? "var("+comparison.color+")" : "";
    const value =
      format(point) +
      " · " +
      (comparison ? comparison.label + (ref ? " · "+referenceText(ref) : "") : (ref ? labStatus(point, ref) + " · " : "") + referenceText(ref));
    if (summary.textContent !== value) summary.textContent = value;
    const g = overlays.get(point);
    info.hidden = !g;
    if (info.guide !== g) {
      info.guide = g;
      info.replaceChildren();
      if (g) describe(info,g);
    }
  }
  function update() {
    labMetric = select.value;
    points = [...visibleSeries.get(labMetric)].sort((a, b) =>
      a["Дата"].localeCompare(b["Дата"]),
    );
    const lastRecord = points.at(-1);
    chart.hidden = legend.hidden = details.hidden = !points.length;
    list.replaceChildren();
    positions = [];
    const latest = points.at(-1);
    template = Object.fromEntries(
      ["Показатель", "Группа", "Единица"].map((name) => [name, lastRecord[name]]),
    );
    if (!latest) return;
    legend.textContent = points.some(p => refs.get(p)?.slice(0,2).some(Number.isFinite))
      ? "┄┄ Границы нормы · 🔴 выше · 🔵 ниже"
      : points.some(p => refs.get(p)?.[4] === "absence") ? "Текстовая норма из бланка · 🔴 выше нормы" : "В бланке нет числовой границы.";
    if (points.some(r=>guideComparison(r,overlays.get(r))) && !points.some(r=>refs.get(r)))
      legend.textContent = "Сравнение со справочным ориентиром по датам";
    positions = drawLabTrends(chart, points, refs, overlays);
    show(latest);
    list.replaceChildren();
    for (const r of [...points].reverse()) {
      const item = el("li", undefined, list);
      const comparison = labDeviation(r,refs.get(r)) || guideComparison(r,overlays.get(r));
      const heading = el("strong", format(r) + " · " + (comparison ? comparison.label + (refs.get(r) ? " · "+referenceText(refs.get(r)) : "") : referenceText(refs.get(r))), item);
      if (comparison) heading.style.color = "var("+comparison.color+")";
      if (overlays.has(r)) describe(el("small","",item),overlays.get(r));
      if (r["Источник / примечание"]) el("p", r["Источник / примечание"], item);
      btn("Источник результата", () => openSource(r), item);
      btn("Изменить результат", () => editLabResult(r, true), item);
      btn(
        "Удалить результат",
        () => {
          if (confirm("Удалить этот результат?"))
            commit(() => data.lab.splice(data.lab.indexOf(r), 1));
        },
        item,
      );
    }
  }
  function choosePoint(event) {
    const rect = chart.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * chart.width) / rect.width;
    const index = positions.reduce(
      (best, next, i) =>
        Math.abs(next - x) < Math.abs(positions[best] - x) ? i : best,
      0,
    );
    show(points[index]);
    return points[index];
  }
  select.onchange = update;
  chart.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "touch") choosePoint(event);
  });
  chart.addEventListener("click", (event) => openSource(choosePoint(event)));
  chart.addEventListener("pointerleave", () => points.length && show(points.at(-1)));
  search.oninput = refresh;
  for(const field of [picker,search,order,select,from,to])field.dataset.viewFilter="";
  panel.getViewFilters=()=>({period:picker.value,from:from.value,to:to.value,
    query:search.value,mode,guideMode,order:order.value,metric:labMetric});
  const saved=restoring?.lab;
  if(saved){
    picker.value=saved.period;
    from.value=saved.from;
    to.value=saved.to;
    from.dataset.initialized="1";
    search.value=saved.query;
    mode=saved.mode;
    guideMode=saved.guideMode;
    order.value=saved.order;
    labMetric=saved.metric;
  }
  refresh();
}
function drawLabTrends(canvas, records, refs, overlays) {
  const plotRef = r => overlays.get(r) || refs.get(r);
  const points = records.map((r) => ({
    time: Date.parse(r["Дата"] + "T12:00:00Z"),
    low: Number(r["Значение"]),
    high: Number(r["Верхняя граница"] || r["Значение"]),
  }));
  const start = points[0].time,
    end = points.at(-1).time;
  const positions = points.map((p) =>
    start === end ? 324 : 76 + ((p.time - start) / (end - start)) * 492,
  );
  const ctx = canvas.getContext("2d");
  if (!ctx) return positions;
  const bounds = records
    .flatMap((r) => plotRef(r)?.slice(0, 2) ?? [])
    .filter(Number.isFinite);
  const min = Math.min(...bounds, ...points.map((p) => p.low));
  const max = Math.max(...bounds, ...points.map((p) => p.high));
  const pad = (max - min) * 0.12 || Math.max(0.001, Math.abs(max) * 0.06);
  const y = (value) =>
    184 - ((value - min + pad) / (max - min + 2 * pad)) * 160;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const colors = getComputedStyle(canvas);
  ctx.font = "22px system-ui";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = colors.color;
  ctx.strokeStyle = colors.color;
  for (const value of new Set([min, (min + max) / 2, max])) {
    ctx.fillText(labNumber.format(value), 0, y(value), 68);
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.moveTo(76, y(value));
    ctx.lineTo(568, y(value));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = colors
    .getPropertyValue("--lab-normal")
    .trim();
  ctx.setLineDash([9, 6]);
  ctx.lineWidth = 2.5;
  records.forEach((r, i) => {
    const ref = plotRef(r);
    ctx.strokeStyle = overlays.has(r) ? "#9371db" : ctx.fillStyle;
    ctx.setLineDash(overlays.has(r) ? [4,4] : [9,6]);
    if (!ref || (ref[0] === null && ref[1] === null)) return;
    const [lo, hi] = ref,
      x = positions[i];
    const left = i ? (positions[i - 1] + x) / 2 : 76,
      right = i === records.length - 1 ? 568 : (positions[i + 1] + x) / 2;
    ctx.globalAlpha = 0.09;
    if (!overlays.has(r)) ctx.fillRect(left, y(hi ?? max), right - left, y(lo ?? min) - y(hi ?? max));
    ctx.globalAlpha = 1;
    for (const v of [lo, hi])
      if (v !== null) {
        ctx.beginPath();
        ctx.moveTo(left, y(v));
        ctx.lineTo(right, y(v));
        ctx.stroke();
      }
  });
  ctx.restore();
  ctx.fillText(shortDate(records[0]["Дата"]), start === end ? 250 : 76, 215);
  if (start !== end) {
    ctx.textAlign = "right";
    ctx.fillText(shortDate(records.at(-1)["Дата"]), 592, 215);
  }
  ctx.fillStyle = ctx.strokeStyle =
    colors.getPropertyValue("--accent").trim() || colors.color;
  ctx.lineWidth = 3;
  if (
    points.every((p) => p.low === p.high) &&
    new Set(points.map((p) => p.time)).size === points.length
  ) {
    ctx.beginPath();
    points.forEach((p, i) =>
      i
        ? ctx.lineTo(positions[i], y(p.low))
        : ctx.moveTo(positions[i], y(p.low)),
    );
    ctx.stroke();
  }
  points.forEach((p, i) => {
    const x = positions[i];
    const comparison = labDeviation(records[i],refs.get(records[i])) || guideComparison(records[i],overlays.get(records[i]));
    ctx.fillStyle = comparison ? colors.getPropertyValue(comparison.color).trim() : ctx.strokeStyle;
    if (p.low !== p.high) {
      ctx.beginPath();
      ctx.moveTo(x, y(p.low));
      ctx.lineTo(x, y(p.high));
      ctx.stroke();
    }
    for (const value of new Set([p.low, p.high])) {
      ctx.beginPath();
      ctx.arc(x, y(value), 5, 0, 2 * Math.PI);
      ctx.fill();
    }
  });
  return positions;
}
function stock() {
  const help=el("details")
  el("summary","Как рассчитать остаток лекарства",help)
  el("p","Укажите дату, остаток на эту дату и расход в сутки. Срок рассчитывается приблизительно. При изменении остатка обновите и дату.",help);
  if(plans().length)el("h3","Автоматический учёт по отметкам")
  plans().forEach((p) => planCard(p, "stock"));
  el("h3","Ручной учёт запасов")
  records("stock", [
    ["Дата", "date", today(), true],
    ["Препарат и форма", "text", "", true],
    ["Остаток (шт.)", "number", "", true],
    ["Расход в сутки (шт.)", "number", ""],
    ["Порог покупки (шт.)", "number", ""],
    ["Комментарий", "text", ""],
  ]);
  data.stock.forEach((x) => {
    if (
      !x.medId &&
      x["Порог покупки (шт.)"] !== "" &&
      Number(x["Остаток (шт.)"]) <= Number(x["Порог покупки (шт.)"])
    )
      note("Проверить запас: " + x["Препарат и форма"]);
  });
  note(
    "Для связанных упаковок остаток рассчитывается по отметкам «Принял». Для прочих препаратов остатки вводятся вручную.",
  );
}
// Preview local Office and ZIP files without executing content or extracting to disk.
async function inspectArchive(file, ext) {
  const tail = new DataView(
    await file.slice(Math.max(0, file.size - 65557)).arrayBuffer(),
  );
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  check(end >= 0);
  const start = tail.getUint32(end + 16, true),
    size = tail.getUint32(end + 12, true);
  check(size <= 4000000 && start + size <= file.size);
  const dir = new DataView(await file.slice(start, start + size).arrayBuffer());
  const files = new Map(),
    decoder = new TextDecoder();
  for (let i = 0; i < dir.byteLength;) {
    check(dir.getUint32(i, true) === 0x02014b50 && files.size < 10000);
    const n = dir.getUint16(i + 28, true);
    const name = decoder.decode(new Uint8Array(dir.buffer, i + 46, n));
    files.set(name, {
      offset: dir.getUint32(i + 42, true),
      length: dir.getUint32(i + 20, true),
      method: dir.getUint16(i + 10, true),
    });
    i += 46 + n + dir.getUint16(i + 30, true) + dir.getUint16(i + 32, true);
  }
  if (ext === "zip")
    return (
      "Содержимое архива\n" + [...files.keys()].join("\n").slice(0, 100000)
    );
  let budget = 5000000;
  async function xml(name) {
    const { offset, length, method } = files.get(name);
    check(length <= 5000000 && (method === 0 || method === 8));
    const header = new DataView(
      await file.slice(offset, offset + 30).arrayBuffer(),
    );
    const pos =
      offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const stream = file.slice(pos, pos + length).stream();
    const reader = (
      method === 8
        ? stream.pipeThrough(new DecompressionStream("deflate-raw"))
        : stream
    ).getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      budget -= value.length;
      if (budget < 0) {
        await reader.cancel();
        throw Error();
      }
      chunks.push(value);
    }
    const raw = await new Blob(chunks).text();
    check(!/<!DOCTYPE/i.test(raw));
    return new DOMParser().parseFromString(raw, "application/xml");
  }
  const strings = files.has("xl/sharedStrings.xml")
    ? Array.from(
        (await xml("xl/sharedStrings.xml")).querySelectorAll("si"),
        (s) => s.textContent,
      )
    : [];
  const names = Array.from(
    (await xml("xl/workbook.xml")).querySelectorAll("sheet"),
    (s) => s.getAttribute("name"),
  );
  const lines = ["Предпросмотр · до 100 строк с листа, без форматирования"];
  for (const key of [...files.keys()]
    .filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x))
    .slice(0, 20)) {
    const sheet = await xml(key);
    lines.push("\n" + (names[Number(key.match(/(\d+)\.xml$/)[1]) - 1] || key));
    for (const row of Array.from(sheet.querySelectorAll("row")).slice(0, 100)) {
      lines.push(
        Array.from(row.querySelectorAll("c"))
          .slice(0, 40)
          .map((c) => {
            const v = c.querySelector("v")?.textContent || "";
            return String(
              c.getAttribute("t") === "s"
                ? strings[v]
                : c.querySelector("is")?.textContent || v,
            ).slice(0, 300);
          })
          .join(" | "),
      );
    }
  }
  return lines.join("\n").slice(0, 150000);
}
let folderFiles = [],
  fileQuery = "",
  fileFilter = "Все",
  oldestFirst = false;
function resetFiles() {
  missingOnly = false;
  folderFiles = [];
  fileQuery = "";
  fileFilter = "Все";
  oldestFirst = false;
}
function projectEntry(file) {
  const path = file.webkitRelativePath || file.name;
  const iso =
    file.name.match(/^(\d{4}-\d\d-\d\d)/)?.[1] ||
    file.name
      .match(/^(\d\d)\.(\d\d)\.(\d{4})/)
      ?.slice(1)
      .reverse()
      .join("-");
  const date = iso || new Date(file.lastModified).toLocaleDateString("sv-SE");
  const title = file.name
    .replace(/^(?:\d{4}-\d\d-\d\d|\d\d\.\d\d\.\d{4})_/, "")
    .replace(/\.[^.]+$/, "")
    .replaceAll("_", " ");
  const ext = file.name.split(".").pop().toLowerCase();
  const kind =
    {
      xlsx: "Таблица Excel",
      md: "Текстовая заметка",
      csv: "Таблица",
      zip: "Архив",
      json: "Данные JSON",
      pdf: "Документ PDF",
      png: "Изображение",
      jpg: "Фотография",
      jpeg: "Фотография",
    }[ext] || "Файл";
  return {
    file,
    path,
    title,
    ext,
    date,
    category: "На устройстве",
    description:
      kind + " · " + path + (iso ? " · дата из имени" : " · дата изменения"),
  };
}
function projectPreview(entry) {
  const { file, ext, path } = entry;
  const dialog = labDialog(file.name);
  el("p", path, dialog);
  const mime = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  }[ext];
  if (mime) {
    const url = URL.createObjectURL(file.slice(0, file.size, mime));
    labObjectUrls.add(url);
    dialog.addEventListener(
      "close",
      () => {
        URL.revokeObjectURL(url);
        labObjectUrls.delete(url);
      },
      { once: true },
    );
    if (ext === "pdf") {
      const link = el("a", "Открыть PDF", dialog);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else {
      const im = el("img", undefined, dialog);
      im.alt = file.name;
      im.src = url;
    }
  } else {
    const preview = el("pre", "Загрузка…", dialog);
    preview.className = "file-preview";
    (async () => {
      if (ext === "xlsx" || ext === "zip") return inspectArchive(file, ext);
      if (
        /^(md|txt|csv|json|xml|js|css|html|log|sql|ps1|yml|ts|mjs|gitignore|py|svg)$/.test(
          ext,
        )
      )
        return (
          (await file.slice(0, 100000).text()) +
          (file.size > 100000 ? "\n… Показано начало файла" : "")
        );
      return "Для этого формата доступно только скачивание.";
    })()
      .then((t) => (preview.textContent = t))
      .catch(
        () =>
          (preview.textContent = "Предпросмотр недоступен. Скачайте оригинал."),
      );
  }
  btn(
    "Скачать файл",
    () => download(file.name, file, "application/octet-stream"),
    dialog,
  );
}
let missingOnly = false;
function missingReports() {
  const conflicts = new Set(rows.filter(blocked).map((r) => r.key));
  return data.lab
    .filter((record) => {
      if (
        !record["Обследование / врач"] ||
        record.therapyNote ||
        record.labDocument ||
        record.therapySource ||
        record.labMeasure ||
        record.labObservation ||
        record.labPlan ||
        record.labReference ||
        record.reportIndex
      )
        return false;
      const note = record["Источник / рекомендации"] || "";
      if (/письменное заключение (?:отсутствует|не выдавалось)/i.test(note))
        return false;
      const { key, linked } = reportSources(record);
      return key && !conflicts.has(key) && !linked.length;
    })
    .sort((a, b) => b.Дата.localeCompare(a.Дата));
}
function documentTabs() {
  const pending = missingReports();
  const tabs = el("div");
  tabs.className = "file-tabs";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Разделы документов");
  for (const [label, value] of [
    ["Все документы", false],
    ["Недостающие · " + pending.length, true],
  ]) {
    const button = btn(
      label,
      () => {
        missingOnly = value;
        if (!value) {
          fileQuery = "";
          fileFilter = "Все";
        }
        render();
        main
          .querySelector('.file-tabs [aria-pressed="true"]')
          ?.focus({ preventScroll: true });
      },
      tabs,
    );
    button.setAttribute("aria-pressed", String(value === missingOnly));
  }
  if (!missingOnly) return;
  const list = el("section");
  list.className = "file-list";
  const status = el(
    "p",
    pending.length
      ? "Записи без прикреплённого оригинала. Перед загрузкой сверьте дату на документе с датой записи."
      : "Нет записей, ожидающих документа.",
    list,
  );
  status.setAttribute("role", "status");
  for (const record of pending) {
    const card = el("article", undefined, list);
    el("small", "Дата записи · " + shortDate(record.Дата), card);
    el("strong", record["Обследование / врач"], card);
    const note =
      record["Источник / рекомендации"] || record["Результат / статус"] || "";
    if (note)
      el("p", note.length > 170 ? note.slice(0, 167) + "…" : note, card);
    const actions = el("div", undefined, card);
    actions.className = "row";
    btn(
      "Загрузить PDF или фото",
      () => labDocumentForm(record),
      actions,
    ).className = "primary";
    if (availableLabRows("labDocument").length)
      btn(
        "Выбрать из документов",
        () => showLabSources(record, [], true),
        actions,
      );
  }
}
function photo() {
  documentTabs();
  if (missingOnly) return;
  const actions = el("div");
  actions.className = "action-pair file-add-actions";
  actions.hidden = Boolean(doctor);
  const docAction = el("div","",actions), photoAction = el("div","",actions);
  el("small","Документ",docAction);
  el("small","Фото",photoAction);
  btn("Добавить документ", () => labDocumentForm(), docAction).className =
    "primary";
  btn("Добавить фото", photoForm, photoAction);
  const details = el("details");
  el(
    "summary",
    folderFiles.length
      ? "Локальная папка · " + folderFiles.length
      : "Показать файлы папки проекта",
    details,
  );
  el(
    "p",
    "Выберите папку проекта. Файлы останутся на этом устройстве до выхода или перезагрузки. Даты локальных файлов берутся из имени или времени изменения.",
    details,
  );
  if (doctor) details.remove();
  const pick = field(details, "Выбрать папку", "file");
  pick.setAttribute("webkitdirectory", "");
  pick.multiple = true;
  pick.onchange = () => {
    if (!pick.files.length) return;
    folderFiles = Array.from(pick.files, projectEntry);
    fileQuery = "";
    fileFilter = "На устройстве";
    render();
  };
  if (folderFiles.length)
    btn(
      "Отключить папку",
      () => {
        resetFiles();
        render();
      },
      details,
    );
  const visits = new Map(data.lab.map((v) => [keys.get(v), v]));
  const via = new Map();
  for (const row of availableLabRows("reportIndex"))
    for (const pair of String(row.links || "").split("\n")) {
      const [from, to] = pair.split("|");
      if (!via.has(to)) via.set(to, from);
    }
  const items = availableLabRows("labDocument").map((doc) => {
    const visit = [...labDocumentLinks(doc), via.get(keys.get(doc))]
      .map((k) => visits.get(k))
      .find((v) => v?.["Результат / статус"]);
    const category = doc.therapyDocument
      ? "Назначения"
      : doc.reportDocument
        ? "Заключения"
        : "Бланки";
    const text =
      doc.Описание || visit?.["Результат / статус"] || doc["Тип даты"];
    return {
      doc,
      title: doc.Название,
      date: doc.Дата,
      path: doc["Имя файла"],
      ext: labMime[doc.fileMime],
      category,
      description: [
        doc.Организация,
        text.length > 160 ? text.slice(0, 157) + "…" : text,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  });
  data.photo.forEach((x, i) =>
    items.push({
      x,
      i,
      title: "Фото дневника",
      path: "photo-" + x.date + "-" + (i + 1) + ".jpg",
      ext: "jpg",
      date: x.date,
      category: "Фотографии",
      description: x.note || "Фото симптомов",
    }),
  );
  const all = items.concat(folderFiles);
  all.sort(
    (a, b) =>
      (oldestFirst ? 1 : -1) * a.date.localeCompare(b.date) ||
      a.title.localeCompare(b.title, "ru"),
  );
  const search = field(main, "Поиск по документам", "search", fileQuery);
  search.placeholder = "Название, описание или дата";
  const tools = el("div");
  tools.className = "row file-tools";
  const filter = el("select", undefined, tools);
  filter.setAttribute("aria-label", "Категория файлов");
  for (const kind of new Set(["Все", ...all.map((x) => x.category)]))
    el("option", kind, filter).value = kind;
  if (!Array.from(filter.options).some((o) => o.value === fileFilter))
    fileFilter = "Все";
  filter.value = fileFilter;
  search.dataset.viewFilter=filter.dataset.viewFilter="";
  const order = btn(
    "",
    () => {
      oldestFirst = !oldestFirst;
      draw();
    },
    tools,
  );
  const list = el("section");
  list.className = "file-list";
  function draw() {
    order.textContent = oldestFirst ? "Сначала старые" : "Сначала новые";
    list.replaceChildren();
    const q = fileQuery.trim().toLowerCase();
    const shown = all.filter(
      (x) =>
        (fileFilter === "Все" || fileFilter === x.category) &&
        (!q ||
          [x.path, x.title, x.description, x.date, shortDate(x.date)]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
    const status = el(
      "p",
      shown.length ? "Файлов · " + shown.length : "Файлы не найдены",
      list,
    );
    status.setAttribute("role", "status");
    let offset = 0;
    function more() {
      for (const item of shown.slice(offset, offset + 12)) {
        const { doc, x, file, title, ext, date, category, description, path } =
          item;
        const card = el("article", undefined, list);
        el(
          "small",
          shortDate(date) +
            " · " +
            category +
            " · " +
            ext.toUpperCase().slice(0, 12),
          card,
        );
        el("strong", title, card);
        el("p", description, card);
        const buttons = el("div", undefined, card);
        buttons.className = "row";
        const photoDoc = x
          ? {
              Название: title,
              Дата: date,
              "Тип даты": description,
              Организация: "Дневник",
              "Имя файла": path,
              fileMime: "image/jpeg",
              fileData: x.image?.split(",")[1],
            }
          : null;
        if(x && sharedFiles.has(x))sharedFiles.set(photoDoc,async active=>{
          const full=await resolveDocument(x,active);
          return {...photoDoc,fileData:full.image.split(",")[1]};
        });
        btn(
          "Посмотреть",
          () =>
            file ? projectPreview(item) : showLabDocument(doc || photoDoc),
          buttons,
        ).className = "primary";
        const saveFile=btn(
          "Скачать",
          async () =>{
            const active=()=>saveFile.isConnected;
            saveFile.disabled=true;
            try{
              const source=file||await resolveDocument(doc||photoDoc,active);
              if(!active())return;
            download(
              path,
              file || labDocumentBytes(source),
              "application/octet-stream",
            );
            }catch{
              if(active())alert("Не удалось скачать файл. Проверьте связь и доступ к дневнику.");
            }finally{saveFile.disabled=false}
          },
          buttons,
        );
        if (doc && !doctor)
          btn("Заменить файл", () => replaceDocument(doc), buttons);
        if (x) photoCard(x, item.i, card);
      }
      offset += 12;
      if (offset < shown.length) {
        const next = btn(
          "Показать ещё",
          () => {
            next.remove();
            more();
          },
          list,
        );
      }
    }
    more();
  }
  search.oninput = () => {
    fileQuery = search.value;
    draw();
  };
  filter.onchange = () => {
    fileFilter = filter.value;
    draw();
  };
  draw();
}
function photoForm() {
  dirty = true;
  main.replaceChildren();
  el("h2", "Новое фото").className = "screen-title";
  focusScreen();
  let f = el("form"),
    d = field(f, "Дата", "date", today(), true),
    n = field(f, "Описание", "textarea"),
    p = field(f, "Фото", "file", "", true);
  p.accept = "image/jpeg,image/png,image/webp";
  let b = el("button", "Сохранить фото", f);
  b.type = "submit";
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      let file = p.files[0];
      const target = db;
      b.disabled = true;
      if (
        !file ||
        file.size > 16 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(file.type)
      )
        throw Error();
      let bitmap = await createImageBitmap(file);
      if (
        db !== target ||
        !f.isConnected ||
        bitmap.width * bitmap.height > 50000000
      ) {
        bitmap.close();
        throw Error();
      }
      let c = document.createElement("canvas"),
        scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
      c.width = Math.round(bitmap.width * scale);
      c.height = Math.round(bitmap.height * scale);
      c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
      bitmap.close();
      commit(() =>
        data.photo.push({
          date: d.value,
          note: n.value,
          image: c.toDataURL("image/jpeg", 0.7),
        }),
      );
    } catch {
      b.disabled = false;
      alert("Не удалось прочитать фото. Попробуйте JPEG или PNG до 16 МБ.");
    }
  };
  cancelForm(f, () => {
    render();
    focusScreen();
  });
}
function photoCard(x, i, a) {
  if (/^data:image\/jpeg;base64,/.test(x.image)) {
    let im = el("img", undefined, a);
    im.src = x.image;
    im.alt = "Фото симптомов";
    im.loading = "lazy";
  }
  btn(
    "Изменить описание",
    () => {
      const value = prompt("Описание", x.note);
      if (value !== null)
        commit(() => {
          x.note = value;
        });
    },
    a,
  );
  btn(
    "Удалить",
    () => {
      if (
        confirm(
          "Удалить фото из дневника? Исходный файл и приватная копия сохранятся.",
        )
      )
        commit(() => data.photo.splice(i, 1));
    },
    a,
  );
}
function download(name, body, type) {
  let a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function csv(rows) {
  let keys = [...new Set(rows.flatMap(Object.keys))];
  let q = (v) =>
    '"' +
    String(v ?? "")
      .replace(/^[=+\-@\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    "\ufeff" +
    [
      keys.map(q).join(";"),
      ...rows.map((r) => keys.map((k) => q(r[k])).join(";")),
    ].join("\r\n")
  );
}

function account() {
  el(
    "p",
    local
      ? "Локальная история не отправляется в облако."
      : "Личный профиль · " + email,
  );
  if (!rows.some(blocked)) note("Конфликтов нет.");
  for (const r of rows.filter(blocked)) {
    const a = el("article");
    el(
      "strong",
      labels[r.key.split(":")[0]] +
        " · " +
        (r.conflict ? "изменение с другого устройства" : "другая копия"),
      a,
    );
    for (const [choice, title, value] of [
      ["mine", "Здесь", r.value],
      [
        "other",
        r.conflict ? "На сервере" : "Другой вариант",
        r.conflict ? r.conflict.value : r.alternatives[0],
      ],
    ]) {
      el("h3", title, a);
      if (!value) el("p", "Запись удалена", a);
      else
        for (const [name, v] of Object.entries(value)) {
          if (name === "image") {
            const image = el("img", undefined, a);
            image.src = v;
            image.alt = "Версия фотографии";
          } else
            el("p", describeField(r.key.split(":")[0], name, v).join(" — "), a);
        }
      btn(
        "Выбрать вариант «" + title + "»",
        () => {
          if (
            confirm(
              "Сохранить выбранную версию? Для сохранения обоих вариантов сначала выгрузите JSON.",
            )
          )
            saveChanges((t, base) => t.put([resolve(r, choice)], base));
        },
        a,
      );
    }
  }
}
function privateBackup(){
  if(local||doctor||expired||!auth)return;
  const owner=db,active=()=>owner===db&&!doctor&&!expired&&!local;
  const api=cloud(owner.owner,auth,active);
  const status=el("p","");
  const save=btn("Копия профиля, ДМС и входящих",async()=>{
    save.disabled=true;
    try{
      status.textContent="Проверка личных разделов…";
      const profile=(await privateRPC(owner,"profile")).info;
      const directory=(await privateRPC(owner,"directory")).info;
      const list=(await unpackDirectory({info:directory})).info;
      const parts=new Map(),files=[],missing=[];
      for(const r of list)if(r.kind==="intake-v1")for(const p of r.parts||[])parts.set(p.digest,p.mime);
      for(const {value:v} of await owner.all())if(v?.phoneDigest)parts.set(v.phoneDigest,Object.keys(labMime).find(m=>labMime[m]===(v.phoneExt||"pdf")));
      let size=0;
      for(const [digest,mime] of parts){
        check(active());
        status.textContent="Оригиналы: "+(files.length+missing.length+1)+" / "+parts.size;
        try{
          check(size<80*1024*1024);
          const bytes=await api.downloadLab(digest,mime);
          size+=bytes.length;
          files.push({digest,mime,data:encodeLabDocument(bytes)});
        }catch{missing.push(digest)}
      }
      const body={format:"private-1",owner:owner.owner,profile,directory,files,missing};
      const checksum=await sha(JSON.stringify(body));
      check(active());
      download("IgA-private-"+today()+".json",JSON.stringify({...body,checksum}),"application/json");
      status.textContent="Оригиналов сохранено: "+files.length+". Не вошло: "+missing.length+". Храните вместе с JSON дневника.";
    }catch{status.textContent="Копия не создана. Проверьте соединение."}
    finally{save.disabled=false}
  });
  const details=el("details");
  el("summary","Восстановить пустые личные разделы",details);
  const input=field(details,"Копия IgA-private","file");input.accept=".json";
  input.onchange=async()=>{
    try{
      const file=input.files[0];check(file&&file.size<=128*1024*1024);
      const {checksum,...body}=JSON.parse(await file.text());
      check(body.owner===owner.owner&&body.format==="private-1"&&checksum===await sha(JSON.stringify(body)));
      const sections=[];
      for(const section of ["profile","directory"]){
        const current=await privateRPC(owner,section);
        if(!current.info.length&&body[section].length)sections.push([section,current.rev]);
      }
      if(!sections.length){status.textContent="Нет пустых разделов для восстановления.";return}
      if(!active()||!confirm("Заполнить только пустые разделы: "+sections.map(([s])=>s==="profile"?"профиль":"ДМС и входящие").join(", ")+"?"))return;
      if(sections.some(([s])=>s==="directory")){
        check(!body.missing.length);
        for(const f of body.files){
          const bytes=labDocumentBytes({fileData:f.data,fileMime:f.mime});
          check(await sha(bytes)===f.digest);
          await api.uploadInbox(bytes,f.mime,f.digest);
        }
      }
      for(const [section,rev] of sections){
        check(active());
        const result=await privateRPC(owner,section,"save",{rev,info:body[section]});
        check(same(result.info,body[section]));
      }
      status.textContent="Личные разделы восстановлены.";
    }catch{status.textContent="Восстановление остановлено. Проверьте профиль, полноту копии и соединение."}
  };
}

function exports() {
  el("h3","Сохранить копию дневника")
  note(
    "JSON содержит фотографии и медицинские данные без шифрования. Храните копии в защищённой папке вне репозитория.",
  );
  btn("Резервная копия JSON", async () => {
    const t = db;
    const body = await archive(await t.all(), t.owner);
    if (t === db)
      download("IgA-v2-" + today() + ".json", body, "application/json");
  }).className = "primary";
  privateBackup();
  btn("Копия для возврата к 1.0", () => {
    if (rows.some(blocked))
      return alert("Сохраните JSON v2 и разрешите конфликты.");
    download(
      "IgA-v1-" + today() + ".json",
      JSON.stringify({ version: 1, data }),
      "application/json",
    );
  });
  const csvPanel = el("details");
  el("summary", "Таблицы для Excel", csvPanel);
  for (const [k, v] of Object.entries(labels)) {
    if (k !== "photo")
      btn(
        v + " — CSV для Excel",
        () =>
          download(
            k + "-" + today() + ".csv",
            csv(
              Object.values(data[k]).map((x) => {
                if (k === "lab" && x.labDocument === true) {
                  const { fileData, ...metadata } = x;
                  return metadata;
                }
                if (k !== "stock" || !x.medId) return x;
                const p = plans().find((p) => p.pack === x);
                return {
                  ...x,
                  "Количество при покупке": x["Остаток (шт.)"],
                  "Остаток (шт.)": p?.left ?? "Требуется сверка",
                };
              }),
            ),
            "text/csv;charset=utf-8",
          ),
        csvPanel,
      );
  }
  el("h3", "Восстановить из резервной копии");
  note(
    "Выберите экспорты 1.0 с Windows и iPhone либо JSON 2.0 этого профиля. Исходные файлы и хранилище 1.0 останутся без изменений.",
  );
  const p = field(main, "Резервные копии", "file");
  p.accept = ".json";
  p.multiple = true;
  const panel = el("section");
  panel.hidden = true;
  p.onchange = async () => {
    const t = db,
      base = rows,
      files = [...p.files];
    panel.replaceChildren();
    panel.hidden = false;
    p.disabled = true;
    dirty = true;
    try {
      check(
        files.length &&
          files.length <= 4 &&
          files.every((f) => /\.json$/i.test(f.name)) &&
          files.reduce((a, f) => a + f.size, 0) <= limit,
      );
      const list = await Promise.all(
        files.map(async (f) => JSON.parse(await f.text())),
      );
      const plan = await preview(base, list, t.owner);
      if (t !== db || !p.isConnected) return;
      plan.sources.forEach((totals, i) => {
        el("strong", files[i].name, panel);
        el(
          "p",
          Object.entries(totals)
            .map(([k, v]) => labels[k] + " — " + v)
            .join(" · "),
          panel,
        );
      });
      const s = plan.stats;
      el(
        "p",
        "Новых — " +
          s.added +
          " · Точных совпадений — " +
          s.duplicate +
          " · Конфликтов — " +
          s.conflict +
          " · Похожих — " +
          s.similar,
        panel,
      );
      el(
        "p",
        "Всего с учётом удалённых — " +
          plan.total +
          ". Похожие записи останутся отдельными. Конфликты можно разобрать в разделе «Облако».",
        panel,
      );
      showPairs(panel, plan.pairs, files);
      const legacy = list.some((x) => x.version === 1);
      const consent = field(
        panel,
        legacy
          ? "Я проверил копии Windows и iPhone и принадлежность данных этому профилю"
          : "Профиль и резервная копия проверены",
        "checkbox",
      );
      const apply = btn(
        "Подтвердить объединение",
        () => {
          if (!consent.checked) return;
          saveChanges(async (target) => {
            check(target === t);
            await target.verifiedImport(plan, base);
            alert(
              "Объединение проверено. Записей добавлено — " +
                s.added +
                ". Конфликтов — " +
                s.conflict +
                ".",
            );
          });
        },
        panel,
      );
      apply.disabled = true;
      consent.onchange = () =>
        (apply.disabled = !consent.checked || !plan.changes.length);
    } catch {
      el(
        "p",
        "Файл не подходит. Проверьте версию, профиль, данные и размер до 128 МБ. Исходные записи не изменены.",
        panel,
      );
    } finally {
      p.disabled = false;
      btn("Отмена", () => refresh(db, true), panel);
    }
  };
  if (local)
    btn("Очистить локальный профиль", () => {
      if (
        confirm(
          "Удалить все записи только этого локального профиля? Сначала сохраните JSON.",
        ) &&
        confirm("Копия сохранена и проверена?")
      ) {
        const name = "iga-v2-" + db.owner;
        lock();
        const request = indexedDB.deleteDatabase(name);
        request.onblocked = () =>
          alert("Закройте другие вкладки профиля для завершения.");
        request.onsuccess = login;
        request.onerror = () => {
          alert("Не удалось очистить профиль.");
          login();
        };
      }
    });
}
let restoring=null;
const pullKey="iga-pull-view-94";
function currentPullView(offset){
  const filters=selector=>main.querySelector(selector)?.getViewFilters?.();
  const view={owner:db.owner,time:Date.now(),tab,page,day,labView,scheduleView,
    wellnessPeriod,wellnessDetails,iqMonday,iqSelected,iqPeriod,
    missingOnly,fileFilter,fileQuery,oldestFirst,lab:filters(".lab-trends"),
    plan:filters(".plan-filters"),directory:filters(".directory"),
    y:Math.max(0,offset),
    open:[...main.querySelectorAll("details")].map((d,i)=>d.open?i:-1).filter(i=>i>=0)};
  return view;
}
function resumePullView(){
  try {
    const v=JSON.parse(sessionStorage.getItem(pullKey));
    sessionStorage.removeItem(pullKey);
    if(!v || v.owner!==db.owner || Date.now()-v.time>300000 || pendingReminder ||
       !Object.hasOwn(screens,v.tab) || doctor || recovering) return;
    if((local||expired)&&["guest","sharing","reminders","inbox"].includes(v.tab))return;
    if(!["trends","plan","visits","files"].includes(v.labView) ||
       !["all","med","routine"].includes(v.scheduleView) ||
       ![v.day,v.iqMonday,v.iqSelected].every(d=>d==null||/^\d{4}-\d\d-\d\d$/.test(d)) ||
       !Array.isArray(v.open) || !Array.isArray(v.wellnessDetails))return;
    ({tab,page,day,labView,scheduleView,wellnessPeriod,wellnessDetails,iqMonday,
      iqSelected,iqPeriod,missingOnly,fileFilter,fileQuery,oldestFirst}=v);
    restoring=v;
  } catch {}
}
function restorePosition(view){
  const heading=main.querySelector(".screen-title");
  const began=performance.now(),until=began+4500;
  let stopped=false;
  function stop(){
    stopped=true;
    for(const type of ["touchstart","wheel","keydown","pointerdown"])window.removeEventListener(type,stop);
  }
  for(const type of ["touchstart","wheel","keydown","pointerdown"])window.addEventListener(type,stop,{passive:true});
  function place(){
    if(stopped||!heading?.isConnected||performance.now()>until)return stop();
    main.querySelectorAll("details").forEach((node,i)=>{node.open=view.open.includes(i)});
    window.scrollTo({top:view.y,behavior:"instant"});
    if(performance.now()-began<450 || Math.abs(scrollY-view.y)>1 || main.querySelectorAll("details").length<=Math.max(-1,...view.open))
      setTimeout(place,100);
    else stop();
  }
  requestAnimationFrame(()=>requestAnimationFrame(place));
}
function enablePullRefresh(reg) {
  const hint = el("div","",document.body);
  hint.className = "pull-hint";
  hint.setAttribute("role","status");
  hint.hidden = true;
  let start, ready=false, checking=false, timerId, offset=0;
  function protectedInput(){
    return dirty || busy || document.querySelector("dialog[open],form[aria-busy=true]");
  }
  function message(text,delay=0){
    clearTimeout(timerId);
    hint.textContent=text;
    hint.hidden=!text;
    if(delay)timerId=setTimeout(()=>{hint.hidden=true},delay);
  }
  function blocked(){
    if(!protectedInput())return false;
    message("Завершите ввод или сохраните изменения",2800);
    return true;
  }
  function reload(){
    if(blocked()){checking=false;return}
    if(checking && db){
      try {sessionStorage.setItem(pullKey,JSON.stringify(currentPullView(offset)))}
      catch {checking=false;message("Не удалось сохранить положение страницы",2800);return}
    }
    location.reload();
  }
  navigator.serviceWorker.addEventListener("controllerchange",()=>{
    if(checking || !$("#update").hidden) reload();
  });
  async function refreshApp(){
    if(checking || blocked())return;
    checking=true;
    message("Проверяем обновления…");
    try {
      if(!reg.waiting && !reg.installing && navigator.onLine) await reg.update();
      const worker=reg.installing;
      if(worker) await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>finish(false),30000);
        function finish(ok){
          clearTimeout(timeout);
          worker.removeEventListener("statechange",watch);
          ok ? resolve() : reject();
        }
        function watch(){
          if(worker.state==="redundant")finish(false);
          else if(["installed","activating","activated"].includes(worker.state))finish(true);
        }
        worker.addEventListener("statechange",watch);
        watch();
      });
      if(blocked()){checking=false;return}
      if(!reg.waiting){reload();return}
      message("Устанавливаем обновление…");
      reg.waiting.postMessage("activate");
      setTimeout(()=>{if(checking){checking=false;message("Повторите обновление",2500)}},10000);
    } catch {
      checking=false;
      message("Не удалось проверить обновление. Повторите позже",3000);
    }
  }
  function cancel(){
    if(start && !checking)message("");
    start=null;
    ready=false;
  }
  document.addEventListener("touchstart",e=>{
    cancel();
    if(checking || e.touches.length!==1 || !db ||
       document.querySelector("dialog[open]") ||
       e.target.closest("input,textarea,select,canvas,[contenteditable],iframe"))return;
    for(let n=e.target;n && n!==document.body;n=n.parentElement)
      if(n.scrollTop>0)return;
    const t=e.touches[0];
    if(t.clientX>24 && t.clientX<innerWidth-24)start={x:t.clientX,y:t.clientY,offset:scrollY,time:performance.now()};
  },{passive:true});
  document.addEventListener("touchmove",e=>{
    if(!start)return;
    const t=e.touches[0],dy=t.clientY-start.y;
    if(e.touches.length!==1 || dy<0 || Math.abs(t.clientX-start.x)>Math.max(12,dy*.75))return cancel();
    if(start.offset>0){
      if(dy<5)return;
      if(performance.now()-start.time<350 || Math.abs(scrollY-start.offset)>2 || !e.cancelable)return cancel();
    }
    if(e.cancelable)e.preventDefault();
    ready=dy>=96;
    message(ready?"↻ Отпустите для обновления":"↓ Потяните вниз для обновления");
  },{passive:false});
  document.addEventListener("touchcancel",cancel);
  document.addEventListener("touchend",()=>{
    const run=ready;
    if(run)offset=start.offset;
    cancel();
    if(run)refreshApp();
  });
}
if (doctorMode==="guest" && "serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(()=>{});
if (!doctor && "serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("./sw.js", { updateViaCache: "none" })
    .then((reg) => {
      const announce = () => {
        if (!reg.waiting || !navigator.serviceWorker.controller) return;
        $("#update").hidden = false;
        $("#update").onclick = () => {
          if (
            confirm(
              "Сохраните формы во всех вкладках и сделайте резервную копию. Обновить приложение?",
            )
          )
            reg.waiting ? reg.waiting.postMessage("activate") : location.reload();
        };
      };
      announce();
      reg.addEventListener("updatefound", () =>
        reg.installing?.addEventListener("statechange", announce),
      );
      enablePullRefresh(reg);
    })
    .catch(() => {
      $("#notice").textContent = "Автономная загрузка пока недоступна.";
    });
}
if (doctor) readDoctor();
else
  start().catch(() => {
    $("#notice").textContent =
      "Не удалось открыть дневник. Проверьте доступ к хранилищу браузера и перезагрузите страницу.";
  });



