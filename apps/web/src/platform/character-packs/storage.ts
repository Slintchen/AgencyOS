import { api, API, getToken } from "../../api";
import type {
  Catalog,
  Manifest,
  PackInfo,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
export const getCatalog = () => api<Catalog>("/character-packs", { cache: "no-store" });
export async function downloadPack(info: PackInfo) {
  const res = await fetch(`${API}/character-packs/${encodeURIComponent(info.id)}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
    cache: "no-store",
  });
  if (!res.ok) throw Error("平台包已下架或无法加载，请刷新目录。");
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength !== info.size) throw Error("平台包已变更，请刷新目录。");
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
    if (Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") !== info.sha256)
      throw Error("素材包校验失败。");
  }
  return new Uint8Array(buffer);
}
// Metadata and payload are committed together, but opening the picker never reads all the ZIPs.
async function storage<T>(
  owner: string,
  write: boolean,
  run: (meta: IDBObjectStore, files: IDBObjectStore) => Pick<IDBRequest<T>, "result">,
) {
  if (!owner) throw Error("请先登录。");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("agencyos.character-packs", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("meta");
      req.result.createObjectStore("files");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["meta", "files"], write ? "readwrite" : "readonly");
      const req = run(tx.objectStore("meta"), tx.objectStore("files"));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? Error("无法写入本机素材库。"));
    });
  } finally {
    db.close();
  }
}
export const localPacks = (owner: string) =>
  storage<Manifest[]>(owner, false, (m) =>
    m.getAll(IDBKeyRange.bound([owner, ""], [owner, "\uffff"])),
  );
export const localFile = (owner: string, id: string) =>
  storage<Uint8Array | undefined>(owner, false, (_, f) => f.get([owner, id]));
export function persist(owner: string, manifest: Manifest, bytes?: Uint8Array) {
  const key = [owner, manifest.id];
  return storage<unknown>(owner, true, (meta, files) => {
    if (bytes) {
      files.put(bytes, key);
      return meta.put(manifest, key);
    }
    files.delete(key);
    return meta.delete(key);
  });
}
