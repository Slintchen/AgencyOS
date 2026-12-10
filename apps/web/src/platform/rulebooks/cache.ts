import { downloadRulebook, type Rulebook } from "./api";
import { evictionOrder, staleEntries, type CachedEntry } from "./helpers";

// The rulebooks this browser has downloaded, in IndexedDB, under the book and the hash of its
// content. A book whose hash is unchanged is read from here and never downloaded again; when the
// list shows another hash (a host replaced the file or edited the document) the old copy is
// dropped. Without IndexedDB (some private windows) every read downloads.

const DB_NAME = "agencyos-rulebooks";
const STORE = "content";
/** The most this cache keeps across all tables; least recently read books go first. */
const MAX_BYTES = 400 * 1024 * 1024;

type Entry = CachedEntry & { tableId: string; kind: Rulebook["kind"]; data: Blob };

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  const next: Promise<IDBDatabase | null> = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: "bookId" });
        store.createIndex("tableId", "tableId");
      };
      request.onsuccess = () => {
        const db = request.result;
        // Let another tab upgrade or delete the cache: close, and open again on the next read.
        const forget = () => {
          if (opening === next) opening = null;
        };
        db.onversionchange = () => {
          db.close();
          forget();
        };
        db.onclose = forget;
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((db) => {
    // An unusable cache is tried again on the next read instead of for the whole page's life.
    if (!db && opening === next) opening = null;
    return db;
  });
  opening = next;
  return next;
}

function run<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function hexSha256(blob: Blob) {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The books of a table this browser holds at the hash the list shows. */
export async function cachedBookIds(tableId: string, books: readonly Rulebook[]) {
  const db = await openDb();
  if (!db) return new Set<string>();
  try {
    const entries = await run<Entry[]>(db, "readonly", (s) =>
      s.index("tableId").getAll(IDBKeyRange.only(tableId)),
    );
    const current = new Map(books.map((b) => [b.id, b.sha256]));
    return new Set(entries.filter((e) => current.get(e.bookId) === e.sha256).map((e) => e.bookId));
  } catch {
    return new Set<string>();
  }
}

/** Drops the copies of a table's books that the list no longer names at the same hash. */
export async function pruneTable(tableId: string, books: readonly Rulebook[]) {
  const db = await openDb();
  if (!db) return;
  try {
    const entries = await run<Entry[]>(db, "readonly", (s) =>
      s.index("tableId").getAll(IDBKeyRange.only(tableId)),
    );
    for (const bookId of staleEntries(entries, books))
      await run(db, "readwrite", (s) => s.delete(bookId));
  } catch {
    // A cache that cannot be tidied is still correct: reads check the hash.
  }
}

async function evict(db: IDBDatabase) {
  const entries = await run<Entry[]>(db, "readonly", (s) => s.getAll());
  for (const bookId of evictionOrder(entries, MAX_BYTES))
    await run(db, "readwrite", (s) => s.delete(bookId));
}

/**
 * A book's content: from this browser when it holds the same hash, else downloaded (and checked
 * against the hash where the browser can compute it) and kept.
 */
export async function readRulebook(book: Rulebook): Promise<{ data: Blob; cached: boolean }> {
  const db = await openDb();
  if (db) {
    try {
      const hit = await run<Entry | undefined>(db, "readonly", (s) => s.get(book.id));
      if (hit && hit.sha256 === book.sha256) {
        void run(db, "readwrite", (s) => s.put({ ...hit, usedAt: Date.now() })).catch(() => {});
        return { data: hit.data, cached: true };
      }
    } catch {
      // Read from the server instead.
    }
  }
  const data = await downloadRulebook(book);
  const actual = await hexSha256(data).catch(() => null);
  if (actual && actual !== book.sha256) throw new Error("下载的规则书与列表不一致，请刷新后重试。");
  if (db) {
    const entry: Entry = {
      bookId: book.id,
      tableId: book.tableId,
      sha256: book.sha256,
      kind: book.kind,
      size: data.size,
      usedAt: Date.now(),
      data,
    };
    void run(db, "readwrite", (s) => s.put(entry))
      .then(() => evict(db))
      .catch(() => {});
  }
  return { data, cached: false };
}
