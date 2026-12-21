import { AuthClient } from "./vendor/auth.js";
import { project, publishable } from "./src/config.js";
import { openDiary } from "./src/db.js";
import { sync, cloud } from "./src/cloud.js";
import {
  check,
  change,
  same,
  snapshot,
  flatten,
  resolve,
  blocked,
  scheduled,
  courseStatus,
  labels,
  hex,
  id,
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
let db,
  rows = [],
  data,
  keys,
  tab = "med",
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
const auth = configured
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
  rows = list.sort(
    (a, b) => a.created.localeCompare(b.created) || a.key.localeCompare(b.key),
  );
  ({ data, keys } = snapshot(rows));
  status();
  render();
}
async function refresh(target, force = false) {
  if (!target || target !== db) return;
  const list = await target.all(),
    time = await target.last();
  if (target !== db) return;
  last = time;
  const stamps = new Map(rows.map((r) => [r.key, r.stamp]));
  const changed =
    (tab === "med" && calendarDay !== today()) ||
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
main.addEventListener("input", () => (dirty = true));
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
  tab = "med";
  calendarDay = day = today();
  if (!device && !needsLogin) localStorage.setItem(remembered, owner);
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
  const device = local;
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
    schedule(0);
  } else if (!saved || session) {
    lock();
    login();
  }
}
function el(tag, text, parent = main) {
  let n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}
function btn(text, fn, parent = main) {
  let n = el("button", text, parent);
  n.onclick = fn;
  return n;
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
  med: "Лекарства",
  health: "Самочувствие",
  lab: "Обследования",
  stock: "Аптечка",
  photo: "Фото",
  export: "Экспорт",
  account: "Облако",
};
function render() {
  if (!db) return;
  dirty = false;
  document.querySelector("#refresh").hidden = true;
  main.replaceChildren();
  let nav = document.querySelector("#nav");
  nav.replaceChildren();
  Object.entries(tabs).forEach(([k, v]) => {
    let b = btn(
      v,
      () => {
        tab = k;
        render();
      },
      nav,
    );
    if (k === tab) b.className = "active";
  });
  el("h2", tabs[tab]);
  ({ med, health, lab, stock, photo, export: exports, account })[tab]();
}
function med() {
  const nowDay = today();
  if (day === calendarDay) day = nowDay;
  calendarDay = nowDay;
  note(
    "Добавьте назначения врача или восстановите личную резервную копию во вкладке Экспорт.",
  );
  let date = field(main, "Дата", "date", day, true);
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
    btn("Сравнить варианты", () => {
      tab = "account";
      render();
    });
  }
  const active = data.meds.filter(
    (m) =>
      scheduled(m, day) &&
      !disputed.has("meds:" + m.id) &&
      !disputed.has("logs:" + day + "|" + m.id),
  );
  let done = active.filter(
    (m) => data.logs[day + "|" + m.id]?.status === "Принял",
  ).length;
  el(
    "p",
    (incomplete ? "Без спорных позиций · " : "") +
      `Принято ${done} из ${active.length}`,
  );
  let pr = el("progress");
  pr.max = active.length || 1;
  pr.value = done;
  active
    .sort((a, b) => a.time.localeCompare(b.time))
    .forEach((m) => {
      let a = el("article");
      el("strong", `${m.time} · ${m.name} · ${m.dose}`, a);
      let k = day + "|" + m.id;
      el("p", data.logs[k]?.status || "Нет отметки", a);
      let r = el("div", undefined, a);
      r.className = "row";
      ["Принял", "Пропустил", "Снять отметку"].forEach((s) =>
        btn(
          s,
          () =>
            commit(() => {
              if (s === "Снять отметку") delete data.logs[k];
              else
                data.logs[k] = {
                  date: day,
                  name: m.name,
                  dose: m.dose,
                  time: m.time,
                  status: s,
                  recorded: new Date().toISOString(),
                };
            }),
          r,
        ),
      );
    });
  el("h2", "Настройка назначений");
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
      `${m.time || "Время не задано"} · ${m.dose} · ${courseStatus(m, day) || "Активно"}`,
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
  btn("Добавить назначение", () =>
    editMed({
      id: crypto.randomUUID(),
      name: "",
      dose: "",
      time: "",
      days: [],
      enabled: false,
      source: "",
    }),
  );
  el("h2", "История отметок");
  Object.values(data.logs)
    .sort((a, b) => b.date.localeCompare(a.date))
    .forEach((x) =>
      el("p", `${x.date} ${x.time} · ${x.name} ${x.dose} — ${x.status}`),
    );
}
function editMed(m) {
  dirty = true;
  main.replaceChildren();
  el("h2", "Подтверждение назначения");
  let f = el("form"),
    name = field(f, "Препарат", "text", m.name, true),
    dose = field(f, "Доза", "text", m.dose, true),
    time = field(f, "Время", "time", m.time, true),
    source = field(
      f,
      "Источник / дата подтверждения врача",
      "text",
      m.source,
      true,
    );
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
      if (startDate.value) n.startDate = startDate.value;
      else delete n.startDate;
      if (endDate.value) n.endDate = endDate.value;
      else delete n.endDate;
      let i = data.meds.findIndex((x) => x.id === m.id);
      if (i < 0) data.meds.push(n);
      else data.meds[i] = n;
    });
  };
  btn("Отмена", render);
}
function records(key, fields) {
  let editing = null;
  let f = el("form"),
    inputs = fields.map(([n, t, v, r]) => field(f, n, t, v, r));
  let b = el("button", "Сохранить запись", f);
  b.type = "submit";
  f.onsubmit = (e) => {
    e.preventDefault();
    const values = Object.fromEntries(
      fields.map(([n], i) => [n, inputs[i].value]),
    );
    commit(() =>
      editing ? Object.assign(editing, values) : data[key].push(values),
    );
  };
  data[key]
    .map((x, i) => ({ x, i }))
    .reverse()
    .forEach(({ x, i }) => {
      let a = el("article");
      Object.entries(x).forEach(([k, v]) => {
        if (v) el("p", `${k}: ${v}`, a);
      });
      btn(
        "Изменить",
        () => {
          dirty = true;
          editing = x;
          inputs.forEach((input, j) => (input.value = x[fields[j][0]] ?? ""));
          b.textContent = "Сохранить изменения";
          f.scrollIntoView();
          inputs[0].focus();
        },
        a,
      );
      btn(
        "Удалить",
        () => {
          if (confirm("Удалить запись?")) commit(() => data[key].splice(i, 1));
        },
        a,
      );
    });
}
function health() {
  records("health", [
    ["Дата", "date", today(), true],
    ["Время", "time", ""],
    ["АД верхнее", "number", ""],
    ["АД нижнее", "number", ""],
    ["Пульс", "number", ""],
    ["Вес кг", "number", ""],
    ["Температура °C", "number", ""],
    ["SpO2 %", "number", ""],
    ["Самочувствие / моча / высыпания", "textarea", ""],
  ]);
  note(
    "При тяжёлой одышке, обмороке, чёрном стуле или сильной боли в животе — 103/112. При температуре ≥38 °C на иммуносупрессии срочно свяжитесь с врачом. Приложение не оценивает состояние автоматически.",
  );
}
function lab() {
  note("Записывайте обследования и рекомендации врача.");
  records("lab", [
    ["Дата", "date", today(), true],
    ["Обследование / врач", "text", "", true],
    ["Результат / статус", "textarea", ""],
    ["Единицы и референс", "text", ""],
    ["Источник / рекомендации", "textarea", ""],
  ]);
}
function stock() {
  records("stock", [
    ["Дата", "date", today(), true],
    ["Препарат и форма", "text", "", true],
    ["Остаток (шт.)", "number", "", true],
    ["Порог покупки (шт.)", "number", ""],
    ["Комментарий", "text", ""],
  ]);
  data.stock.forEach((x) => {
    if (
      x["Порог покупки (шт.)"] !== "" &&
      Number(x["Остаток (шт.)"]) <= Number(x["Порог покупки (шт.)"])
    )
      note("Проверить запас: " + x["Препарат и форма"]);
  });
  note("Остатки вводятся вручную, автоматически не списываются.");
}
function photo() {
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
  data.photo.forEach((x, i) => {
    let a = el("article");
    el("p", x.date + " · " + x.note, a);
    if (/^data:image\/jpeg;base64,/.test(x.image)) {
      let im = el("img", undefined, a);
      im.src = x.image;
      im.alt = "Фото симптомов";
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
  });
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
function exports() {
  note(
    "JSON содержит фотографии и медицинские данные без шифрования. Храните копии в защищённой папке вне репозитория.",
  );
  btn("Резервная копия JSON", async () => {
    const t = db;
    const body = await archive(await t.all(), t.owner);
    if (t === db)
      download("IgA-v2-" + today() + ".json", body, "application/json");
  }).className = "primary";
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
            csv(Object.values(data[k])),
            "text/csv;charset=utf-8",
          ),
        csvPanel,
      );
  }
  el("h2", "Проверка и объединение");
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
if ("serviceWorker" in navigator) {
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
            reg.waiting.postMessage("activate");
        };
      };
      announce();
      reg.addEventListener("updatefound", () =>
        reg.installing?.addEventListener("statechange", announce),
      );
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!$("#update").hidden) location.reload();
      });
    })
    .catch(() => {
      $("#notice").textContent = "Автономная загрузка пока недоступна.";
    });
}
start().catch(() => {
  $("#notice").textContent =
    "Не удалось открыть дневник. Проверьте доступ к хранилищу браузера и перезагрузите страницу.";
});
