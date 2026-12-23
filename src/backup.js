import {
  check,
  kinds,
  labels,
  stable,
  same,
  sha,
  change,
  validate,
  id,
} from "./model.js";
export const limit = 128 * 1024 * 1024;
export async function archive(rows, owner) {
  const items = rows.map((r) => ({
    key: r.key,
    value: r.value,
    created: r.created,
    modified: r.modified,
    version: r.version,
    variants: [
      ...(r.conflict ? [r.conflict.value] : []),
      ...(r.alternatives || []),
    ],
  }));
  const file = {
    version: 2,
    owner: owner.startsWith("device-") ? "local" : owner,
    items,
  };
  return JSON.stringify({ ...file, checksum: await sha(stable(file)) });
}
async function parse(file, owner) {
  check(file && [1, 2].includes(file.version));
  if (file.version === 2) {
    const { checksum, ...content } = file;
    check(
      file.owner === (owner.startsWith("device-") ? "local" : owner) &&
        Array.isArray(file.items) &&
        checksum === (await sha(stable(content))),
    );
    return file.items.map(({ key, value, variants, created, modified }) => {
      check(
        typeof created === "string" &&
          typeof modified === "string" &&
          Array.isArray(variants) &&
          Number.isFinite(Date.parse(created)) &&
          Number.isFinite(Date.parse(modified)),
      );
      return { key, value, variants, created, modified };
    });
  }
  const d = file.data;
  check(
    d &&
      Object.keys(d).length === 6 &&
      d.logs &&
      typeof d.logs === "object" &&
      !Array.isArray(d.logs),
  );
  const items = [];
  for (const kind of kinds) {
    const counts = new Map();
    if (kind !== "logs") check(Array.isArray(d[kind]));
    for (const [ref, value] of Object.entries(d[kind])) {
      check(value && typeof value === "object");
      let part;
      if (kind === "meds") part = value.id;
      else if (kind === "logs") part = ref;
      else {
        validate(kind + ":temp", value);
        const hash = await sha(stable(value));
        const n = (counts.get(hash) || 0) + 1;
        counts.set(hash, n);
        part = "v1_" + hash + "_" + n;
      }
      items.push({ key: kind + ":" + part, value, variants: [] });
    }
  }
  return items;
}
export async function preview(rows, files, owner) {
  check(files.length > 0 && files.length <= 4);
  const result = new Map(rows.map((r) => [r.key, r])),
    changes = new Map(),
    sources = [];
  const stats = { added: 0, duplicate: 0, conflict: 0, similar: 0 };
  const hints = new Map(),
    comparisons = [],
    origins = new Map();
  function hint(key, v) {
    const kind = key.split(":")[0];
    if (!v || kind === "logs") return "";
    if (kind === "lab" && v.labMeasure === true)
      return stable([kind, v["Дата"], v["Показатель"], v["Единица"]]);
    if (kind === "lab" && v.labDocument === true)
      return stable(["labDocument", v["Дата"], v["Название"], v["Имя файла"]]);
    if (kind === "lab" && v.labPlan === true)
      return stable(["labPlan", v["Анализы"], v["Срок"]]);
    return stable([
      kind,
      v["Дата"] ?? v.date,
      v["Время"] ?? v.time,
      v.name ?? v["Обследование / врач"] ?? v["Препарат и форма"],
    ]);
  }
  for (const r of rows) hints.set(hint(r.key, r.value), r.key);
  for (const [source, file] of files.entries()) {
    const totals = Object.fromEntries(kinds.map((k) => [k, 0]));
    const items = await parse(file, owner);
    check(items.length <= 50000);
    for (const item of items) {
      const { key } = item;
      for (const value of [item.value, ...item.variants]) {
        validate(key, value);
        const old = result.get(key);
        let row;
        if (!old) {
          row = change(null, key, value);
          if (item.created) {
            row.created = item.created;
            row.modified = item.modified;
          }
          stats.added++;
          const h = hint(key, value);
          if (h && hints.has(h)) {
            stats.similar++;
            comparisons.push({
              first: hints.get(h),
              key,
              value,
              source,
              similar: true,
            });
          }
          hints.set(h, key);
          origins.set(key, source);
        } else if (
          [
            old.value,
            ...(old.alternatives || []),
            ...(old.conflict ? [old.conflict.value] : []),
          ].some((v) => same(v, value))
        ) {
          stats.duplicate++;
          continue;
        } else {
          comparisons.push({ first: key, key, value, source, similar: false });
          row = {
            ...old,
            alternatives: [...(old.alternatives || []), value],
            stamp: id(),
          };
          stats.conflict++;
        }
        result.set(key, row);
        changes.set(key, row);
      }
      totals[key.split(":")[0]]++;
    }
    sources.push(totals);
  }
  // Source labels are for preview only. Never attach file names to stored data.
  const pairs = comparisons.map((c) => ({
    ...c,
    prior: result.get(c.first).value,
    priorSource: origins.get(c.first),
  }));
  return {
    sources,
    stats,
    changes: [...changes.values()],
    total: result.size,
    pairs,
  };
}

const medLabels = {
  name: "Препарат",
  dose: "Доза",
  days: "Дни",
  time: "Время",
  enabled: "Активно",
  startDate: "Начало курса",
  endDate: "Последний день курса",
  source: "Источник",
  tracking: "Режим учёта",
  prescribed: "Дата назначения",
  purpose: "Цель",
  beforeStart: "До начала",
  monitor: "Самоконтроль",
  reviewName: "Контроль",
  reviewDays: "Дней до контроля",
  reminderDays: "Дней до окончания запаса",
  id: "Идентификатор",
};
export function describeField(kind, k, v) {
  if (kind === "lab" && k === "fileData")
    return ["Документ", v ? "Файл вложен" : ""];
  if (kind !== "meds") return [k, v];
  if (k === "tracking" && v === "daily-unit") v = "По одной таблетке в день";
  if (k === "days" && Array.isArray(v))
    v = v.map((d) => ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][d]).join(", ");
  if (k === "enabled" && typeof v === "boolean") v = v ? "Да" : "Нет";
  return [Object.hasOwn(medLabels, k) ? medLabels[k] : k, v];
}
export function showPairs(parent, pairs, files) {
  function add(container, tag, text) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    container.append(el);
    return el;
  }
  for (const p of pairs) {
    const kind = p.key.split(":")[0];
    const card = add(parent, "details");
    add(
      card,
      "summary",
      (p.similar ? "Похожая запись · " : "Конфликт · ") +
        labels[kind] +
        (kind === "meds" ? " · " + (p.prior?.name || p.value?.name || "") : ""),
    );
    for (const [source, value, other] of [
      [p.priorSource, p.prior, p.value],
      [p.source, p.value, p.prior],
    ]) {
      const section = add(card, "article");
      add(
        section,
        "strong",
        source === undefined ? "Текущий профиль" : files[source].name,
      );
      if (!value) {
        add(section, "p", "Запись удалена");
        continue;
      }
      for (const key of new Set([
        ...Object.keys(value),
        ...Object.keys(other || {}),
      ])) {
        if (key === "image" && kind === "photo") {
          if (value.image) {
            const img = add(section, "img");
            img.alt = "Фотография из копии";
            img.loading = "lazy";
            img.src = value.image;
          }
          continue;
        }
        const [label, content] = describeField(kind, key, value[key]);
        const line = add(section, "p");
        add(
          line,
          same(value[key], other?.[key]) ? "span" : "strong",
          label +
            " — " +
            (content === undefined
              ? "нет поля"
              : content === ""
                ? "не заполнено"
                : String(content)),
        );
      }
    }
  }
}
