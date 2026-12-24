import { maxSide, type Point, type Scene } from "./model";

export type Background = NonNullable<Scene["background"]>;

type Geometry = Omit<Background, "id" | "zoom">;

// Keep both partial edge cells, including when dragging the image to the left/up.
// Ignore floating-point noise at exact grid intersections (e.g. a third of a pixel).
function axis(length: number, pitch: number, offset?: number) {
  if (!Number.isInteger(length) || length < 1 || length > 8192) throw Error("底图尺寸无效");
  if (!Number.isFinite(pitch) || pitch < 1 || pitch > 8192) throw Error("格距须为 1 至 8192 px");
  if (offset !== undefined && (!Number.isFinite(offset) || Math.abs(offset) > 8192))
    throw Error("底图偏移须在 ±8192 px 以内");
  const size = length / pitch;
  const shift = (offset ?? 0) / pitch;
  const start = Math.max(0, shift - Math.floor(shift + 1e-10));
  const count = Math.ceil(size + start - 1e-10);
  if (count > maxSide) throw Error(`含边缘的每边最多 ${maxSide} 格，请增大格距或减小偏移`);
  return { count, size, start: offset === undefined ? (count - size) / 2 : start };
}

export function gridLayout({ width, height, pitch, pitchY = pitch, offsetX, offsetY }: Geometry) {
  const x = axis(width, pitch, offsetX);
  const y = axis(height, pitchY, offsetY);
  return { cols: x.count, rows: y.count, x: x.start, y: y.start, width: x.size, height: y.size };
}

export function gridFor(width: number, height: number, pitch: number) {
  const { cols, rows } = gridLayout({ width, height, pitch });
  return { cols, rows };
}

export function limitsFor(width: number, height: number) {
  const length = Math.max(width, height);
  const min = Math.max(1, Math.ceil(length / maxSide)),
    max = Math.max(min, Math.ceil(length / 4));
  return { min, max, suggested: Math.max(min, Math.min(max, Math.round(length / 24))) };
}

export function imageRect(bg: Background, cell: number, origin?: Point) {
  const rect = gridLayout(bg);
  return {
    x: (rect.x + (origin?.x ?? 0)) * cell,
    y: (rect.y + (origin?.y ?? 0)) * cell,
    width: rect.width * cell,
    height: rect.height * cell,
  };
}

export function pixelDistance(bg: Background | undefined, a: Point, b: Point) {
  const pitch = bg?.pitch ?? 48;
  return Math.hypot((a.x - b.x) * pitch, (a.y - b.y) * (bg?.pitchY ?? pitch));
}

// Keep binary images out of the JSON draft and its history. Cache keys are local only.
const cacheName = "agencyos-tactical-backgrounds-v1";
function key(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("底图编号无效");
  return `/__tactical_images__/${id}`;
}
// Store bytes rather than handles to transient files. Keep Cache Storage as a reader for old drafts.
type StoredImage = { type: string; bytes: ArrayBuffer };
async function imageRecord<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("agencyos-tactical-assets", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("backgrounds");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("backgrounds", mode);
      const request = action(tx.objectStore("backgrounds"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? Error("图片保存失败"));
    });
  } finally {
    db.close();
  }
}
export async function storeBackground(id: string, file: File) {
  const value: StoredImage = { type: file.type, bytes: await file.arrayBuffer() };
  await imageRecord("readwrite", (store) => store.put(value, key(id)));
}
export async function removeBackground(id: string) {
  await imageRecord("readwrite", (store) => store.delete(key(id)));
  if (typeof caches !== "undefined" && (await caches.has(cacheName)))
    await (await caches.open(cacheName)).delete(key(id));
}
export async function backgroundBlob(id: string) {
  const saved = await imageRecord<StoredImage | undefined>("readonly", (store) =>
    store.get(key(id)),
  ).catch(() => undefined);
  if (saved) return new Blob([saved.bytes], { type: saved.type });
  const response = typeof caches !== "undefined" && (await caches.match(key(id), { cacheName }));
  if (!response) throw Error("本地底图不存在");
  return response.blob();
}
export async function readBackground(id: string) {
  return decodeImage(await backgroundBlob(id));
}
export async function decodeImage(file: Blob) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("请选择 PNG、JPEG 或 WebP 图片");
  if (file.size > 24 * 1024 * 1024) throw Error("底图文件不能超过 24 MB");
  const data = new DataView(await file.slice(0, 12).arrayBuffer());
  if (
    data.byteLength < 12 ||
    !(
      (file.type === "image/png" &&
        data.getUint32(0) === 0x89504e47 &&
        data.getUint32(4) === 0x0d0a1a0a) ||
      (file.type === "image/jpeg" && data.getUint16(0) === 0xffd8) ||
      (file.type === "image/webp" &&
        data.getUint32(0) === 0x52494646 &&
        data.getUint32(8) === 0x57454250)
    )
  )
    throw Error("文件内容和图片格式不符");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw Error("图片无法读取，请检查文件");
    });
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h || w > 8192 || h > 8192 || w * h > 33554432)
      throw Error("底图最长边为 8192 px，最多 3200 万像素");
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
