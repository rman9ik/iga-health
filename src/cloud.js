import {
  check,
  validate,
  sha,
  bytes,
  jpeg,
  receive,
  blocked,
  now,
  labMime,
  labDocumentBytes,
  checkLabDocument,
  encodeLabDocument,
} from "./model.js";
import { project, publishable } from "./config.js";
export function cloud(owner, auth, active) {
  async function request(path, options = {}) {
    check(active());
    const {
      data: { session },
    } = await auth.getSession();
    if (!active() || session?.user.id !== owner) throw Error("auth");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(project + path, {
        ...options,
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: {
          ...options.headers,
          apikey: publishable,
          Authorization: "Bearer " + session.access_token,
        },
      });
      if (res.status === 401) throw Error("auth");
      if (!res.ok) {
        if (
          options.method === "POST" &&
          path.startsWith("/storage/") &&
          [400, 409].includes(res.status)
        ) {
          const body = await res.json();
          if (
            res.status === 409 ||
            body.error === "Duplicate" ||
            body.code === "Duplicate" ||
            body.statusCode === "409"
          )
            return null;
        }
        throw Error("http");
      }
      const result =
        path.startsWith("/storage/") && !options.method
          ? new Uint8Array(await res.arrayBuffer())
          : await res.json();
      check(active());
      return result;
    } finally {
      clearTimeout(timer);
    }
  }
  const path = (digest, upload = false) =>
    "/storage/v1/object/" +
    (upload ? "" : "authenticated/") +
    "iga-v2-private/" +
    owner +
    "/" +
    digest +
    ".jpg";
  async function download(digest) {
    check(typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest));
    const buf = await request(path(digest));
    check(buf.length <= 2097152 && (await sha(buf)) === digest);
    return buf;
  }
  function labPath(digest, mime, upload = false) {
    check(
      typeof digest === "string" &&
        /^[a-f0-9]{64}$/.test(digest) &&
        Object.hasOwn(labMime, mime),
    );
    return (
      "/storage/v1/object/" +
      (upload ? "" : "authenticated/") +
      "iga-lab-private/" +
      owner +
      "/" +
      digest +
      "." +
      labMime[mime]
    );
  }
  async function downloadLab(digest, mime) {
    const buf = checkLabDocument(await request(labPath(digest, mime)), mime);
    check((await sha(buf)) === digest);
    return buf;
  }
  async function decode(r, local) {
    check(
      r.owner_id === owner &&
        typeof r.created_at === "string" &&
        Number.isFinite(Date.parse(r.created_at)) &&
        typeof r.updated_at === "string" &&
        Number.isFinite(Date.parse(r.updated_at)) &&
        Number.isSafeInteger(r.version) &&
        r.version > 0 &&
        typeof r.deleted === "boolean" &&
        r.deleted === (r.payload === null),
    );
    let value = r.payload;
    if (r.key.startsWith("photo:") && value) {
      const { digest, ...rest } = value;
      let image = local?.value?.image;
      if (!image || (await sha(bytes(image))) !== digest) {
        const buf = await download(digest);
        let str = "";
        for (let i = 0; i < buf.length; i += 16384)
          str += String.fromCharCode(...buf.subarray(i, i + 16384));
        image = jpeg + btoa(str);
      }
      value = { ...rest, image };
    }
    if (r.key.startsWith("lab:") && value?.labDocument === true) {
      const { digest, ...rest } = value;
      const cached = local?.value;
      const fileData =
        cached?.labDocument === true &&
        typeof cached.fileData === "string" &&
        cached.fileMime === rest.fileMime &&
        (await sha(labDocumentBytes(cached))) === digest
          ? cached.fileData
          : encodeLabDocument(await downloadLab(digest, rest.fileMime));
      value = { ...rest, fileData };
    }
    validate(r.key, value);
    return {
      value,
      key: r.key,
      version: r.version,
      created: r.created_at,
      modified: r.updated_at,
    };
  }
  return {
    decode,
    downloadLab,
    async phone(op = "list", arg = null) {
      return request("/rest/v1/rpc/iga_drop_owner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, arg }),
      });
    },
    async analyze(input) {
      return request("/functions/v1/iga-intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },
    async uploadInbox(buf, mime, digest) {
      checkLabDocument(buf, mime);
      check((await sha(buf)) === digest);
      await request(labPath(digest, mime, true), {
        method: "POST",
        headers: { "Content-Type": mime, "x-upsert": "false" },
        body: buf,
      });
      await downloadLab(digest, mime);
    },
    async page(after) {
      const params = new URLSearchParams({
        owner_id: "eq." + owner,
        order: "key.asc",
        limit: "100",
        select: "*",
      });
      if (after) params.set("key", "gt." + after);
      return request("/rest/v1/iga_v2_records?" + params);
    },
    async push(r) {
      let payload = r.value;
      if (r.key.startsWith("photo:") && payload) {
        const { image, ...rest } = payload;
        const buf = bytes(image),
          digest = await sha(buf);
        await request(path(digest, true), {
          method: "POST",
          headers: { "Content-Type": "image/jpeg", "x-upsert": "false" },
          body: buf,
        });
        await download(digest);
        payload = { ...rest, digest };
      }
      if (r.key.startsWith("lab:") && payload?.labDocument === true) {
        const { fileData, ...rest } = payload;
        const buf = labDocumentBytes(payload);
        const digest = await sha(buf);
        await request(labPath(digest, rest.fileMime, true), {
          method: "POST",
          headers: { "Content-Type": rest.fileMime, "x-upsert": "false" },
          body: buf,
        });
        await downloadLab(digest, rest.fileMime);
        payload = { ...rest, digest };
      }
      const result = await request("/rest/v1/rpc/iga_v2_apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_owner: owner,
          p_key: r.key,
          p_expected: r.version,
          p_op: r.op,
          p_payload: payload,
        }),
      });
      check(result.key === r.key);
      return decode(result, r);
    },
  };
}
// Full keyset reconciliation includes all tombstones. Revisit from the start on every run.
export async function sync(db, api, active) {
  let failed = false,
    changed = false;
  async function apply(local, server) {
    check(active());
    const needsDocument =
      local?.version === server.version &&
      !local.op &&
      server.value?.labDocument === true &&
      typeof local.value?.fileData !== "string";
    const next = needsDocument
      ? { ...local, value: server.value, stamp: crypto.randomUUID() }
      : receive(local, server);
    if (next !== local) {
      await db.put([next], local ? [local] : []);
      changed = true;
    }
  }
  async function attempt(fn) {
    try {
      await fn();
    } catch (e) {
      if (
        !active() ||
        e.message === "auth" ||
        e.name === "AbortError" ||
        e instanceof TypeError
      )
        throw e;
      failed = true;
    }
  }
  for (const r of await db.all()) {
    if (!r.op || blocked(r)) continue;
    check(active());
    await attempt(async () => {
      const s = await api.push(r);
      check(s.version > r.version);
      await apply(r, s);
    });
  }
  let after = "";
  const seen = new Set();
  while (true) {
    check(active());
    const page = await api.page(after);
    check(Array.isArray(page));
    if (!page.length) break;
    for (const r of page) {
      check(typeof r.key === "string" && r.key > after);
      after = r.key;
      seen.add(r.key);
      const local = await db.get(r.key);
      if (local && local.version > r.version) throw Error("regression");
      if (
        local &&
        local.version === r.version &&
        (r.payload?.labDocument !== true ||
          typeof local.value?.fileData === "string")
      )
        continue;
      await attempt(async () => apply(local, await api.decode(r, local)));
    }
  }
  const rows = await db.all();
  if (failed || rows.some((r) => r.version && !seen.has(r.key)))
    throw Error("incomplete");
  if (!rows.some((r) => r.op || blocked(r))) await db.mark(now());
  return changed;
}
