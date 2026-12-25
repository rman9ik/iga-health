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
export function describe(raw) {
  return {
    text: cleanText(raw),
    source: /archimedes|архимедес/i.test(raw)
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
  const format = details ? describe : cleanText;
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
