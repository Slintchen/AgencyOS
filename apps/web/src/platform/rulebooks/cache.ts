import { downloadRulebook, type Rulebook } from "./api";
import { evictionOrder, staleEntries, type CachedEntry } from "./helpers";

// The rulebooks this browser has downloaded, in IndexedDB, under the book and the hash of its
// content. A book whose hash is unchanged is read from here and never downloaded again; when the
// list shows another hash (a host replaced the file or edited the document) the old copy is
// dropped. Without IndexedDB (some private windows) every read downloads.

const DB_NAME = "agencyos-rulebooks";
/**
 * Two stores: `books` holds what is known of each copy (small, read and rewritten freely), `files`
 * the content (up to 50 MB each), read only to show a book and written only when one arrives.
 */
const BOOKS = "books";
const FILES = "files";
const VERSION = 2;
/** The most this cache keeps across all tables; least recently read books go first. */
const MAX_BYTES = 400 * 1024 * 1024;

type Meta = CachedEntry & { tableId: string; kind: Rulebook["kind"] };
type Content = { bookId: string; data: Blob };

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  const next: Promise<IDBDatabase | null> = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        // Version 1 kept content and what is known of it in one store: start afresh.
        for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
        db.createObjectStore(BOOKS, { keyPath: "bookId" }).createIndex("tableId", "tableId");
        db.createObjectStore(FILES, { keyPath: "bookId" });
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

/** Runs `work` in one transaction over `stores`; resolves with its result once committed. */
function run<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = work(tx);
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const metasOf = (db: IDBDatabase, tableId: string) =>
  run<Meta[]>(db, [BOOKS], "readonly", (tx) =>
    tx.objectStore(BOOKS).index("tableId").getAll(IDBKeyRange.only(tableId)),
  ).then((all) => all ?? []);

/** Drops copies, what is known of them and their content together. */
const drop = (db: IDBDatabase, bookIds: string[]) =>
  bookIds.length
    ? run(db, [BOOKS, FILES], "readwrite", (tx) => {
        for (const id of bookIds) {
          tx.objectStore(BOOKS).delete(id);
          tx.objectStore(FILES).delete(id);
        }
      })
    : Promise.resolve(undefined);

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
    const current = new Map(books.map((b) => [b.id, b.sha256]));
    const entries = await metasOf(db, tableId);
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
    await drop(db, staleEntries(await metasOf(db, tableId), books));
  } catch {
    // A cache that cannot be tidied is still correct: reads check the hash.
  }
}

async function evict(db: IDBDatabase) {
  const entries = await run<Meta[]>(db, [BOOKS], "readonly", (tx) =>
    tx.objectStore(BOOKS).getAll(),
  );
  await drop(db, evictionOrder(entries ?? [], MAX_BYTES));
}

/**
 * A book's content: from this browser when it holds the same hash, else downloaded (and checked
 * against the hash where the browser can compute it) and kept.
 */
export async function readRulebook(book: Rulebook): Promise<{ data: Blob; cached: boolean }> {
  const db = await openDb();
  if (db) {
    try {
      const hit = await run<Meta | undefined>(db, [BOOKS], "readonly", (tx) =>
        tx.objectStore(BOOKS).get(book.id),
      );
      if (hit && hit.sha256 === book.sha256) {
        const file = await run<Content | undefined>(db, [FILES], "readonly", (tx) =>
          tx.objectStore(FILES).get(book.id),
        );
        if (file) {
          // Only the small record is written again, never the content.
          void run(db, [BOOKS], "readwrite", (tx) => {
            tx.objectStore(BOOKS).put({ ...hit, usedAt: Date.now() });
          }).catch(() => {});
          return { data: file.data, cached: true };
        }
      }
    } catch {
      // Read from the server instead.
    }
  }
  const data = await downloadRulebook(book);
  const actual = await hexSha256(data).catch(() => null);
  if (actual && actual !== book.sha256) throw new Error("下载的规则书与列表不一致，请刷新后重试。");
  if (db) {
    const meta: Meta = {
      bookId: book.id,
      tableId: book.tableId,
      sha256: book.sha256,
      kind: book.kind,
      size: data.size,
      usedAt: Date.now(),
    };
    void run(db, [BOOKS, FILES], "readwrite", (tx) => {
      tx.objectStore(BOOKS).put(meta);
      tx.objectStore(FILES).put({ bookId: book.id, data } satisfies Content);
    })
      .then(() => evict(db))
      .catch(() => {});
  }
  return { data, cached: false };
}
