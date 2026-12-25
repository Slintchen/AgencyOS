import { sheetStride } from "./model";
import { restoreProject, serializeProject, type Project } from "./scenes";
import { demo } from "./demo";
import { eventSample, eventSheets } from "./events/samples";
import { oldInn } from "./inn";
import tilesUrl from "./inn.png";
export type Sheet = {
  category?: string;
  removed?: boolean;
  name: string;
  url: string;
  size: number;
  columns: number;
  rows: number;
};
export const sample: Sheet = {
  name: "旧旅馆 · 原创",
  url: tilesUrl,
  size: 32,
  columns: 5,
  rows: 10,
};
const example = new URLSearchParams(location.search).get("demo");
const key =
  "agencyos:tactical-map:local:v1" +
  (example === "events" ? ":events" : example !== null ? ":demo" : "");
export function loadDraft(): { project: Project; sheets: Sheet[]; unreadable?: boolean } {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    if (data === null && example === "events")
      return { project: eventSample(), sheets: [sample, ...eventSheets()] };
    if (data === null && example !== null) return { project: demo(), sheets: [sample] };
    if (data === null) return { project: restoreProject({ scene: oldInn() }), sheets: [sample] };
    if (
      Array.isArray(data.sheets) &&
      data.sheets.every((s: Sheet) => s.removed || s.url.startsWith("data:image/png;base64,"))
    )
      return { project: restoreProject(data), sheets: [sample, ...data.sheets] };
  } catch {
    /* Private browsing can disable local storage. */
  }
  return { project: restoreProject({ scene: oldInn() }), sheets: [sample], unreadable: true };
}
export function saveDraft(project: Project, sheets: Sheet[]) {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ ...serializeProject(project), sheets: sheets.slice(1) }),
    );
    return true;
  } catch {
    return false;
  }
}

export async function importPng(file: File, size: number, verifySize = false): Promise<Sheet> {
  if (file.size > 3 * 1024 * 1024) throw new Error("PNG 请控制在 3 MB 以内");
  const data = new DataView(await file.slice(0, 24).arrayBuffer());
  if (data.byteLength < 24 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a)
    throw new Error("请选取 PNG 图片");
  const width = data.getUint32(16),
    height = data.getUint32(20);
  const columns = width / size,
    rows = height / size;
  if (![columns, rows].every((n) => Number.isInteger(n) && n > 0))
    throw new Error(`图片尺寸 ${width} × ${height} 无法按 ${size} px 整格切分`);
  if (columns * rows > sheetStride || width > 4096 || height > 4096)
    throw new Error("图集过大，请分成较小的图集");
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法读取文件"));
    reader.readAsDataURL(file.slice(0, file.size, "image/png"));
  });
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => {
    throw new Error("PNG 解码失败");
  });
  if (verifySize && (img.naturalWidth !== width || img.naturalHeight !== height))
    throw new Error("图集尺寸与图片内容不符");
  return { name: file.name.replace(/\.png$/i, ""), size, columns, rows, url };
}
