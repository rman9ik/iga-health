// Self-hosted workers. No file, metadata or text leaves the browser here.
const ticketPattern =
  /талон\s+на\s+при[её]м(?:\s+к\s+врачу)?|дәрігердің қабылдауына арналған талон/iu;
export function appointment(raw) {
  const s = raw.normalize("NFKC").replace(/\s+/g, " ");
  if (
    !ticketPattern.test(s) ||
    /отмен|аннулир|неявка|перенес|перенёс|состоялся|не действител/i.test(s)
  )
    return null;
  const dates = new Set();
  for (const m of s.matchAll(
    /(?:явиться|явка|дата (?:и время )?(?:при[её]ма|явки|визита)|күні\s*\(числа\)|при[её]м назначен на)\s*[:—-]?\s*(\d{2})[./](\d{2})[./](20\d\d)(?!\d)(?:\s+(?:в\s+)?([01]\d|2[0-3]):([0-5]\d))?/giu,
  )) {
    const day = m[3] + "-" + m[2] + "-" + m[1];
    if (
      !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day
    )
      return null;
    dates.add(day + (m[4] ? " " + m[4] + ":" + m[5] : ""));
  }
  if (dates.size !== 1) return null;
  const [day, time = ""] = [...dates][0].split(" ");
  const specs = [
    "общая врачебная практика",
    "кардиолог",
    "нефролог",
    "терапевт",
    "сосудистый хирург",
    "уролог",
    "ревматолог",
    "невролог",
    "эндокринолог",
  ].filter((x) => new RegExp("(?<![а-яё])" + x + "(?![а-яё])", "iu").test(s));
  const specialty = specs.length === 1 ? specs[0] : "";
  return {
    day,
    time,
    specialty,
    title:
      "Приём у врача" +
      (specialty ? " · " + specialty : "") +
      (time ? " · " + time : ""),
  };
}
export function cleanText(s) {
  const visit = appointment(s);
  if (visit)
    return (
      "Талон на приём к врачу. Явиться " +
      visit.day.split("-").reverse().join(".") +
      (visit.time ? " " + visit.time : "") +
      ". " +
      visit.specialty
    );
  if (ticketPattern.test(s)) return "";
  return s
    .normalize("NFKC")
    .replace(/\0/g, "")
    .split(/\r?\n/)
    .filter(
      (l) =>
        !/(?:[А-ЯЁӘІҢҒҮҰҚӨҺ]{3,}\s+[А-ЯЁӘІҢҒҮҰҚӨҺ]{3,}|[А-ЯЁ][а-яё]+(?:ов|ев|ин|ова|ева|ина|ский|ская)\s+[А-ЯЁ][а-яё]+|(?:^|\s)(?:ФИО|Имя|ИМЯ|Науқас|Аты|Пациент|СНИЛС|Телефон|Мекенжай|Адрес)\s*[:/]|\d{2}\.\d{2}\.19\d\d)/u.test(
          l,
        ) &&
        !/(?:иин|жсн|паспорт|фамил|рождени|фио|ф\.и\.о|әке|науқас|пациент\s*:|имя\s*:|контакт|адрес|мекенжай|телефон|мобильный|@|www\.|https?:|полис|№\s*\d{5}|(?:\d[ \t()+-]*){8})/iu.test(
          l,
        ) &&
        !/(?:[А-ЯЁ][а-яё]{2,}\s+[А-ЯЁ][а-яё]{2,}\s+[А-ЯЁ][а-яё]{2,})/u.test(
          l,
        ) &&
        !/(?:амбулаторной карты|картасының|улица|проспект|квартир|дом\s*:|дата выдачи|удостоверен|эпц|эцп|тел\.|имя\b|^\s*[А-ЯЁӘІҢҒҮҰҚӨҺ]{5,}(?:\s|$)|[а-яё]+(?:ович|евич|овна|евна|ұлы|қызы)(?![а-яё])|[А-ЯЁ][а-яё]+\s+[А-ЯЁ]\.\s*[А-ЯЁ]\.)/u.test(
          l,
        ) &&
        !/(?:улица|проспект|квартир|дом\s*:|имя\s*\/|эцп|\+7[ (]|(?:\d[ .()-]*){10})/iu.test(
          l,
        ),
    )
    .join("\n")
    .trim();
}
// Build a new payload from known labels. Never forward a source line or a document identifier.
export function labFields(raw) {
  const s = raw.normalize("NFKC").replace(/\s+/g, " ");
  if (
    ticketPattern.test(s) ||
    /отмен[её]н|аннулир|предварительн|не выполнен|не готов/iu.test(s)
  )
    return "";
  const tests = [
    ...s.matchAll(/(?<![\p{L}\d])[BВ]\d{2}\.\d{3}\.\d{3}(?!\d)/giu),
  ];
  if (
    tests.length === 1 &&
    /[BВ]03\.103\.003\s+Обнаружение скрытой крови в кале/iu.test(s)
  ) {
    const values = [
      ...s.matchAll(
        /скрытая кровь\s*\(экспресс[- ]метод\)\s+(отрицательно|положительно)(?=\s|$)/giu,
      ),
    ];
    if (
      values.length !== 1 ||
      (/положительно/iu.test(s) && /отрицательно/iu.test(s))
    )
      return "";
    return (
      "Анализ кала. Скрытая кровь (экспресс-метод): " +
      (values[0][1].toLowerCase() === "отрицательно"
        ? "отрицательно"
        : "положительно") +
      "."
    );
  }
  if (
    /анализ мочи/iu.test(s) &&
    /физико-химические свойства/iu.test(s) &&
    /микроскопическое исследование/iu.test(s)
  ) {
    const fields = [];
    for (const [label, re] of [
      [
        "Относительная плотность",
        /относительная плотность\s+(1[0-1]\d{2})(?=\s)/giu,
      ],
      ["pH", /р[нh] реакция\s+([4-9](?:[.,]\d)?)(?=\s)/giu],
      [
        "Белок на анализаторе",
        /белок на анализаторе\s+\+\s*\((\d[.,]\d{1,3})\)\s+отрицательно\s+г\/л/giu,
      ],
      [
        "Лейкоциты",
        /лейкоциты\s+(\d{1,3}\s*[-–]\s*\d{1,3})\s+\d+\s*[-–]\s*\d+\s+в поле зр/giu,
      ],
      [
        "Эритроциты неизменённые",
        /эритроциты неизмен[её]нные\s+(\d{1,3}\s*[-–]\s*\d{1,3})\s+отсутствуют\s+в поле зр/giu,
      ],
      [
        "Эритроциты изменённые",
        /эритроциты измен[её]нные\s+(\d{1,3}\s*[-–]\s*\d{1,3})\s+отсутствуют\s+в поле зр/giu,
      ],
    ]) {
      const matches = [...s.matchAll(re)];
      if (matches.length > 1) return "";
      if (matches.length)
        fields.push(
          label +
            ": " +
            matches[0][1] +
            (label.startsWith("Белок")
              ? " г/л"
              : label.endsWith("ты") || label.startsWith("Эритро")
                ? " в поле зрения"
                : ""),
        );
    }
    return fields.length >= 3
      ? "Общий анализ мочи. Только распознанные показатели:\n" +
          fields.join("\n")
      : "";
  }
  const allowed = new Map([
    ["креатинин", "мкмоль/л"],
    ["глюкоза", "ммоль/л"],
    ["мочевина", "ммоль/л"],
    ["гемоглобин", "г/л"],
    ["альбумин", "г/л"],
    ["калий", "ммоль/л"],
    ["натрий", "ммоль/л"],
    ["с-реактивный белок", "мг/л"],
  ]);
  const rows = new Map();
  for (const line of raw.normalize("NFKC").split(/\r?\n/)) {
    const m = line
      .trim()
      .toLowerCase()
      .match(
        /^([а-яё-]+)\s*:?\s+(\d{1,4}(?:[.,]\d{1,3})?)\s+(мкмоль\/л|ммоль\/л|мг\/л|г\/л)$/u,
      );
    if (!m || allowed.get(m[1]) !== m[3]) continue;
    if (rows.has(m[1])) return "";
    rows.set(
      m[1],
      m[1] + ": " + m[2].replace(",", ".") + " " + allowed.get(m[1]),
    );
  }
  if (
    !rows.size ||
    !/(анализ крови|биохимия крови)/iu.test(s) ||
    /моч[аиуе]|кал[ае] |предыдущ/iu.test(s)
  )
    return "";
  return "Анализ крови. Распознанные строки:\n" + [...rows.values()].join("\n");
}
export function describe(raw) {
  const flat = raw.normalize("NFKC").replace(/\s+/g, " ");
  const clinic =
    /городская поликлиника\s*(?:no|n|№)\s*1(?!\d).{0,100}города Алматы/iu.test(
      flat,
    );
  const arch = /archimedes|архимедес/i.test(flat);
  const dates = [
    ...new Set(
      [...flat.matchAll(/(?<!\d)(\d\d)\.(\d\d)\.(20\d\d)\s+\d\d:\d\d/g)].map(
        (m) => m[3] + "-" + m[2] + "-" + m[1],
      ),
    ),
  ];
  return {
    automatic: clinic !== arch ? labFields(raw) : "",
    day:
      dates.length === 1 &&
      Number.isFinite(Date.parse(dates[0])) &&
      new Date(dates[0]).toISOString().startsWith(dates[0])
        ? dates[0]
        : "",
    text: cleanText(raw),
    source:
      clinic && !arch
        ? "Городская поликлиника № 1 · Алматы"
        : arch && !clinic
          ? "Archimedes"
          : /damumed|даму[ -]?мед/i.test(raw)
            ? "Damumed"
            : "Источник не определён",
    kind: ticketPattern.test(raw)
      ? "Талон"
      : /результат.*исследован|референс|анализ мочи|нормативн.*величин/i.test(
            raw,
          )
        ? "Анализы"
        : /направление на/i.test(raw)
          ? "Направление"
          : /консультация|заключение врача/i.test(raw)
            ? "Консультация"
            : "Документ",
  };
}
export async function recognize(file, details = false) {
  const format = details?.metadata ? raw=>({...documentFacts(raw),refs:matchPoints(raw,details.day,details.base)}) : details ? describe : cleanText;
  const path = new URL("../vendor/", import.meta.url).href;
  let worker, doc, bitmap;
  async function scan(source) {
    if (!worker) {
      await import("../vendor/ocr.js");
      worker = await globalThis.Tesseract.createWorker(["rus", "eng"], 1, {
        workerBlobURL: false,
        workerPath: path + "worker.min.js",
        corePath: path + "tesseract-core-lstm.wasm.js",
        langPath: path.slice(0, -1),
        cacheMethod: "none",
      });
    }
    return (await worker.recognize(source)).data.text;
  }
  const canvas = document.createElement("canvas");
  try {
    if (file.type !== "application/pdf") {
      bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 2300 / Math.max(bitmap.width, bitmap.height));
      canvas.width = bitmap.width * scale;
      canvas.height = bitmap.height * scale;
      canvas
        .getContext("2d")
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return format(await scan(canvas));
    }
    const pdf = await import("../vendor/pdf.js");
    pdf.GlobalWorkerOptions.workerSrc = path + "pdf.worker.js";
    doc = await pdf.getDocument({
      data: await file.arrayBuffer(),
      isEvalSupported: false,
      useWasm: false,
      disableFontFace: true,
      maxImageSize: 20000000,
    }).promise;
    if (doc.numPages > 30) throw Error("pages");
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      let s = (await page.getTextContent()).items
        .map((i) => (i.str || "") + (i.hasEOL ? "\n" : " "))
        .join("");
      if (s.trim().length < 80) {
        const { width, height } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(3, 2100 / Math.max(width, height)),
        });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext("2d"), viewport })
          .promise;
        s = await scan(canvas);
      }
      pages.push(s);
      page.cleanup();
    }
    return format(pages.join("\n\n"));
  } finally {
    bitmap?.close();
    canvas.width = 0;
    await worker?.terminate();
    await doc?.destroy();
  }
}

/** Only role-labelled lines. Never use the patient line as a clinician. */
export function documentFacts(raw) {
  const fields = new Set(), names = new Set();
  for (const line of raw.normalize("NFKC").split(/[\r\n]+/)) {
    const s = line.trim().replace(/\s+/g, " ");
    const org = s.match(/^(?:организация|лаборатория|клиника|медицинская организация)\s*:\s*(.{3,110})$/iu);
    if (org && !/\d{6}|пациент|иин|фио|https?:/iu.test(org[1])) fields.add(org[1]);
    const m = s.match(/^(врач|лечащий врач|направивший врач|исполнитель|врач-[а-яё-]+)\s*:\s*([\p{L}-]{2,40} (?:[\p{L}-]{2,40}(?: [\p{L}-]{2,40})?|\p{L}\. ?\p{L}\.))$/iu);
    if (m && !/не указан|не извест|пациент|отсутствует/iu.test(m[2])) names.add(m[1]+" — "+m[2]);
  }
  const known = [[/archimedes|архимедес/iu,"Archimedes Medical Group"],[/immunodal/iu,"IMMUNODAL"],[/инвитро|invitro/iu,"ИНВИТРО"],[/городская поликлиника\s*(?:no|№)\s*1(?!\d).{0,100}алматы/iu,"Городская поликлиника № 1, Алматы"]].filter(([re])=>re.test(raw));
  return {organization: fields.size===1?[...fields][0]:!fields.size&&known.length===1?known[0][1]:"",
    staff:[...names].join(". ").slice(0,180)};
}
export function relatedSources(entries, refs, docKey) {
  const lines = s => (s||"").split("\n").filter(Boolean);
  // An explicit existing reference to a consultation is required. Never infer a prescription by name.
  return entries.filter(({value:v})=>v?.therapySource && !lines(v.sources).includes(docKey) &&
    lines(v.sources).some(key=>refs.includes(key)));
}


export function matchPoints(raw,day,base) {
  if(!day)return [];
  const flat=raw.normalize("NFKC").replace(/\s+/gu," ");
  const dates=new Set([...flat.matchAll(/\b(\d\d)\.(\d\d)\.(20\d\d)\b/g)].map(m=>m[3]+"-"+m[2]+"-"+m[1]));
  if(!dates.has(day)||dates.size!==1)return [];
  const fields=labFields(raw);
  if(!fields.startsWith("Анализ крови."))return [];
  const refs=[];
  for(const line of fields.split("\n").slice(1)){
    const match=line.match(/^(.+): ([\d.]+) (.+)$/u);
    if(!match)continue;
    const candidates=base.filter(({value:v})=>v?.labMeasure&&v.Дата===day&&
      v.Показатель.toLowerCase()===match[1]&&v.Единица.toLowerCase()===match[3]);
    if(candidates.length===1&&Number(candidates[0].value.Значение)===Number(match[2])&&
      !candidates[0].value["Верхняя граница"])refs.push(candidates[0].key);
  }
  return refs;
}

