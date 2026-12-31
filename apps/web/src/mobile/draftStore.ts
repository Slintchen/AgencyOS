// Android WebView batches localStorage writes for seconds. Use transactions for
// embedded drafts, including deletion, so a restart never revives an older mirror.
let connection: Promise<IDBDatabase> | undefined;

export function embeddedDrafts() {
  return (
    typeof document !== "undefined" && document.documentElement.classList.contains("agency-android")
  );
}

function open() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open("agencyos-mobile-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("public");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
  }));
}

export async function draftTransaction(action: (store: IDBObjectStore) => void) {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("public", "readwrite", { durability: "strict" });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      action(tx.objectStore("public"));
    });
    return true;
  } catch {
    // Disabled storage or a full disk must not prevent chat.
    return false;
  }
}
