import { check } from "./model.js";
export async function openDiary(owner) {
  check(owner);
  const db = await new Promise((ok, fail) => {
    const req = indexedDB.open("iga-v2-" + owner, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("records", { keyPath: "key" });
      req.result.createObjectStore("meta");
    };
    req.onerror = () => fail(req.error);
    req.onsuccess = () => ok(req.result);
  });
  db.onversionchange = () => db.close();
  const read = (store, key) =>
    new Promise((ok, fail) => {
      const tx = db.transaction(store),
        s = tx.objectStore(store);
      const req = key ? s.get(key) : s.getAll();
      tx.oncomplete = () => ok(req.result);
      tx.onabort = () => fail(tx.error);
    });
  // All comparisons and writes happen inside the same transaction, including bulk import.
  function put(changes, expected) {
    const stamps = new Map(expected.map((r) => [r.key, r.stamp]));
    return new Promise((ok, fail) => {
      const tx = db.transaction("records", "readwrite");
      const store = tx.objectStore("records");
      tx.oncomplete = () => ok();
      tx.onabort = () => fail(tx.error || Error("stale"));
      for (const r of changes) {
        const request = store.get(r.key);
        request.onsuccess = () => {
          if (request.result?.stamp !== stamps.get(r.key)) {
            tx.abort();
            return;
          }
          store.put(r);
        };
      }
    });
  }
  return {
    owner,
    close: () => db.close(),
    all: () => read("records"),
    get: (key) => read("records", key),
    last: () => read("meta", "last"),
    put,
    async verifiedImport(plan, expected) {
      await put(plan.changes, expected);
      const actual = new Map((await read("records")).map((r) => [r.key, r]));
      check(
        plan.changes.every(
          (r) => JSON.stringify(actual.get(r.key)) === JSON.stringify(r),
        ),
      );
    },
    async mark(time) {
      return new Promise((ok, fail) => {
        const tx = db.transaction("meta", "readwrite");
        tx.objectStore("meta").put(time, "last");
        tx.oncomplete = () => ok();
        tx.onabort = () => fail(tx.error);
      });
    },
  };
}
