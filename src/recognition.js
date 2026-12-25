// Self-hosted workers. No file, metadata or text leaves the browser here.
export function cleanText(s) {
  return s
    .normalize("NFKC")
    .replace(/\0/g, "")
    .split(/\r?\n/)
    .filter(
      (l) =>
        !/(?:иин|жсн|паспорт|фамил|рождени|фио|ф\.и\.о|әке|науқас|пациент\s*:|имя\s*:|контакт|адрес|мекенжай|телефон|мобильный|@|www\.|https?:|полис|№\s*\d{5}|(?:\d[ \t()+-]*){8})/iu.test(
          l,
        ) &&
        !/(?:[А-ЯЁ][а-яё]{2,}\s+[А-ЯЁ][а-яё]{2,}\s+[А-ЯЁ][а-яё]{2,})/u.test(l),
    )
    .join("\n")
    .trim();
}
export async function recognize(file) {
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
      return cleanText(await scan(canvas));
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
      pages.push(cleanText(s));
      page.cleanup();
    }
    return pages.join("\n\n");
  } finally {
    bitmap?.close();
    canvas.width = 0;
    await worker?.terminate();
    await doc?.destroy();
  }
}
