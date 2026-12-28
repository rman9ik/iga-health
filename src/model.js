export const kinds = ["meds", "logs", "health", "lab", "stock", "photo"];
export const labels = {
  meds: "Назначения",
  logs: "Приём",
  health: "Самочувствие",
  lab: "Обследования",
  stock: "Аптечка",
  photo: "Фото",
};
export function check(ok) {
  if (!ok) throw new Error("invalid");
}
export const id = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export function stable(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
  return (
    "{" +
    Object.keys(v)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + stable(v[k]))
      .join(",") +
    "}"
  );
}
export const same = (a, b) => stable(a) === stable(b);
export function hex(buf) {
  return Array.from(new Uint8Array(buf), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function sha(v) {
  return hex(
    await crypto.subtle.digest(
      "SHA-256",
      typeof v === "string" ? new TextEncoder().encode(v) : v,
    ),
  );
}
export const jpeg = "data:image/jpeg;base64,";
export const labDocumentLimit = 12 * 1024 * 1024;
export const labMime = Object.freeze({
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
});
export function encodeLabDocument(buf) {
  let str = "";
  for (let i = 0; i < buf.length; i += 16384)
    str += String.fromCharCode(...buf.subarray(i, i + 16384));
  return btoa(str);
}
export function checkLabDocument(buf, mime) {
  const signatures = {
    pdf: [37, 80, 68, 70, 45],
    jpg: [255, 216, 255],
    png: [137, 80, 78, 71, 13, 10, 26, 10],
  };
  const extension = labMime[mime];
  check(
    Object.hasOwn(labMime, mime) &&
      buf.length <= labDocumentLimit &&
      signatures[extension].every((byte, index) => buf[index] === byte),
  );
  return buf;
}
export function labDocumentBytes(value) {
  const data = value.fileData;
  check(
    typeof data === "string" &&
      data.length <= 4 * Math.ceil(labDocumentLimit / 3),
  );
  return checkLabDocument(
    Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
    value.fileMime,
  );
}
export function bytes(image) {
  check(
    typeof image === "string" &&
      image.length <= 2800000 &&
      image.startsWith(jpeg),
  );
  const b = Uint8Array.from(atob(image.slice(jpeg.length)), (c) =>
    c.charCodeAt(0),
  );
  check(
    b.length <= 2097152 &&
      b[0] === 255 &&
      b[1] === 216 &&
      b.at(-2) === 255 &&
      b.at(-1) === 217,
  );
  // v1/v2 canvas output: refuse EXIF, XMP, IPTC and comments before upload.
  let i = 2,
    frame = false;
  while (i < b.length - 2) {
    check(b[i++] === 255);
    const marker = b[i++],
      len = b[i] * 256 + b[i + 1];
    check(![225, 237, 254].includes(marker) && len >= 2 && i + len <= b.length);
    if (marker === 192 || marker === 194) {
      const h = b[i + 3] * 256 + b[i + 4],
        w = b[i + 5] * 256 + b[i + 6];
      check(w && h && Math.max(w, h) <= 1000);
      frame = true;
    }
    if (marker === 218) {
      check(frame);
      return b;
    }
    i += len;
  }
  throw Error("jpeg");
}
const object = (x) => x && typeof x === "object" && !Array.isArray(x);
const validDay = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  !isNaN(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s);
const safeId = /^[A-Za-z0-9_-]{1,128}$/;
// Calendar dates are local diary days. Both endpoints belong to the course.
export function courseStatus(m, day) {
  if (m.tracking === "daily-unit" && !m.startDate) return "Приём ещё не начат";
  if (!m.enabled) return "Выключено";
  if (m.startDate && day < m.startDate) return "Курс ещё не начался";
  if (m.endDate && day > m.endDate) return "Курс завершён";
  return "";
}
// Use civil dates, independently of the device time zone and DST.
function shiftDay(day, count) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function takenDays(m, logs, today) {
  return Object.entries(logs)
    .filter(
      ([key, log]) =>
        key === log.date + "|" + m.id &&
        log.date <= today &&
        log.status === "Принял",
    )
    .map(([, log]) => log.date)
    .sort();
}
// A package stores the quantity received. Never decrement it on sync or render.
export function dailyPlan(m, logs, pack, today) {
  const taken = takenDays(m, logs, today);
  const first = taken[0];
  const total = Number(pack["Остаток (шт.)"]);
  const left = Math.max(0, total - taken.length);
  const result = { first, total, left, used: taken.length };
  if (!first) return result;
  result.review = shiftDay(first, m.reviewDays);
  const marked = ["Принял", "Пропустил"].includes(
    logs[today + "|" + m.id]?.status,
  );
  // The final dose day is inclusive. A missed or unrecorded past dose uses no stock.
  result.last = left
    ? shiftDay(today, left - 1 + Number(marked))
    : taken[total - 1];
  result.buy = shiftDay(result.last, -m.reminderDays);
  return result;
}
export function scheduled(m, day) {
  return (
    validDay(day) &&
    !courseStatus(m, day) &&
    m.days.includes(new Date(day + "T12:00:00Z").getUTCDay())
  );
}
export function validate(key, value) {
  validateRecord(key,value,false);
}
export function validateSharedMetadata(key,value){
  validateRecord(key,value,true);
}
function validateRecord(key,value,metadata) {
  const [kind, ref, ...extra] = key.split(":");
  check(
    kinds.includes(kind) &&
      !extra.length &&
      (kind === "logs"
        ? /^\d{4}-\d\d-\d\d\|[a-zA-Z0-9_-]{1,128}$/.test(ref)
        : !!ref && safeId.test(ref)),
  );
  if (value === null) return;
  check(object(value) && Object.keys(value).length <= 80);
  for (const [k, v] of Object.entries(value)) {
    check(
      k.length < 180 && !["__proto__", "constructor", "prototype"].includes(k),
    );
    if (
      (kind === "photo" && k === "image") ||
      (kind === "lab" && value.labDocument === true && k === "fileData")
    )
      continue;
    if (kind === "meds" && k === "days") continue;
    check(
      (typeof v === "string" && v.length <= 32000 && !v.includes("\0")) ||
        Number.isFinite(v) ||
        typeof v === "boolean",
    );
  }
  const strings = (...keys) => keys.every((k) => typeof value[k] === "string");
  if (kind === "meds") {
    if (value.tracking === "daily-unit") {
      check(
        strings("source", "purpose", "beforeStart", "monitor", "reviewName") &&
          validDay(value.prescribed) &&
          (!value.enabled || !!value.startDate) &&
          // Dated courses also use daily stock tracking. Both dates are checked below.
          (value.endDate === undefined || !!value.startDate) &&
          Array.isArray(value.days) &&
          new Set(value.days).size === 7 &&
          [value.reviewDays, value.reminderDays].every(
            (n) => Number.isInteger(n) && n > 0 && n <= 3650,
          ),
      );
    }
    check(
      value.id === ref &&
        strings("time", "name", "dose") &&
        (value.startDate === undefined || validDay(value.startDate)) &&
        (value.endDate === undefined || validDay(value.endDate)) &&
        (!value.startDate ||
          !value.endDate ||
          value.startDate <= value.endDate) &&
        typeof value.enabled === "boolean" &&
        Array.isArray(value.days) &&
        value.days.length <= 7 &&
        value.days.every((d) => Number.isInteger(d) && d >= 0 && d < 7),
    );
  } else if (kind === "logs") {
    check(
      validDay(value.date) &&
        ref.startsWith(value.date + "|") &&
        strings("name", "dose", "time", "status", "recorded"),
    );
  } else if (kind === "photo") {
    check(
      validDay(value.date) &&
        strings("note") &&
        !Object.hasOwn(value, "digest"),
    );
    if(metadata)check(!Object.hasOwn(value,"image"));
    else bytes(value.image);
  } else {
    check(validDay(value["Дата"]));
    if (kind === "lab" && value.labDocument === true) {
      check(
        value.labMeasure !== true &&
          value.labPlan !== true &&
          strings(
            "Название",
            "Организация",
            "Имя файла",
            "Тип даты",
            "Связи",
            "fileMime",
          ) &&
          value["Название"].trim() &&
          value["Имя файла"].trim() &&
          !Object.hasOwn(value, "digest") &&
          (!value["Связи"] ||
            value["Связи"]
              .split("\n")
              .every((k) => /^lab:[A-Za-z0-9_-]{1,128}$/.test(k))),
      );
      if(metadata)check(!Object.hasOwn(value,"fileData") && Object.hasOwn(labMime,value.fileMime));
      else labDocumentBytes(value);
    }
    if (kind === "lab" && value.labPlan === true) {
      check(
        value.labMeasure !== true &&
          strings(
            "Анализы",
            "Периодичность",
            "Срок",
            "Источник / примечание",
          ) &&
          value["Анализы"].trim() &&
          (!value["Срок"] || validDay(value["Срок"])),
      );
    }
    if (kind === "lab" && value.labMeasure === true) {
      const low = value["Значение"];
      const high = value["Верхняя граница"];
      const numeric = (v) =>
        typeof v === "string" &&
        /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) &&
        Number.isFinite(Number(v)) &&
        Math.abs(Number(v)) <= 1e12;
      check(
        strings("Показатель", "Единица", "Группа", "Источник / примечание") &&
          value["Показатель"].trim().length > 0 &&
          numeric(low) &&
          (high === "" || (numeric(high) && Number(high) >= Number(low))),
      );
    }
    if (kind === "stock" && value.medId !== undefined) {
      const count = Number(value["Остаток (шт.)"]);
      check(
        strings("medId", "Препарат и форма") &&
          safeId.test(value.medId) &&
          Number.isInteger(count) &&
          count > 0 &&
          count <= 10000,
      );
    }
  }
  const meta = { ...value };
  if (kind === "photo") delete meta.image;
  if (kind === "lab" && value.labDocument === true) delete meta.fileData;
  check(new TextEncoder().encode(JSON.stringify(meta)).length <= 100000);
}
export function change(row, key, value) {
  validate(key, value);
  return {
    ...row,
    key,
    value,
    version: row?.version ?? 0,
    created: row?.created ?? now(),
    modified: now(),
    op: id(),
    stamp: id(),
  };
}
export function receive(row, server) {
  if (row && server.version <= row.version) return row;
  if (row?.conflict?.version >= server.version) return row;
  const alternatives = [...(row?.alternatives ?? [])];
  if (
    row?.conflict &&
    !same(server.value, row.conflict.value) &&
    !alternatives.some((v) => same(v, row.conflict.value))
  ) {
    alternatives.push(row.conflict.value);
  }
  if (row?.op && !same(row.value, server.value)) {
    return { ...row, conflict: server, alternatives, stamp: id() };
  }
  return { ...server, alternatives, stamp: id() };
}
export function resolve(row, choice) {
  let { conflict, alternatives = [], ...base } = row;
  const other = conflict ?? { value: alternatives[0] };
  if (!conflict) alternatives = alternatives.slice(1);
  const next = conflict ? { ...conflict } : base;
  if (choice === "other")
    return {
      ...(conflict ? next : change(base, base.key, other.value)),
      stamp: id(),
      alternatives,
    };
  check(choice === "mine");
  return {
    ...(conflict ? change(next, row.key, row.value) : base),
    stamp: id(),
    alternatives,
  };
}
export const blocked = (r) => !!(r.conflict || r.alternatives?.length);
export function snapshot(rows) {
  const data = {
    meds: [],
    logs: {},
    health: [],
    lab: [],
    stock: [],
    photo: [],
  };
  const keys = new WeakMap();
  for (const r of rows) {
    if (!r.value) continue;
    const [kind, ref] = r.key.split(":");
    const copy = structuredClone(r.value);
    keys.set(copy, r.key);
    if (kind === "logs") data.logs[ref] = copy;
    else data[kind].push(copy);
  }
  return { data, keys };
}
export function flatten(data, keys) {
  const items = new Map();
  for (const kind of kinds)
    for (const [ref, v] of Object.entries(data[kind])) {
      const key =
        kind === "logs"
          ? "logs:" + ref
          : kind === "meds"
            ? "meds:" + v.id
            : (keys.get(v) ?? kind + ":" + id());
      items.set(key, v);
    }
  return items;
}
