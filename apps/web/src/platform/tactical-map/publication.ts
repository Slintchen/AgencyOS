import { type Project } from "./scenes";
import { destination } from "./editor";
import { rawTile } from "./transform";
import { sheetStride, surfaces } from "./model";
import { type Sheet } from "./sheets";
import { decodeImage, imageRect } from "./background";
import type { parseMap } from "./projectFile";

// Publish individual raster cells, never an atlas or source image containing unrevealed locations.
export async function publication(project: Project, assets?: Awaited<ReturnType<typeof parseMap>>) {
  const output = [];
  let bytes = 0;
  const images = new Map<string, HTMLImageElement>();
  async function image(sheet: Sheet) {
    let img = images.get(sheet.url);
    if (!img) {
      img = new Image();
      img.src = sheet.url;
      await img.decode();
      images.set(sheet.url, img);
    }
    return img;
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  function encode() {
    const uri = canvas.toDataURL();
    bytes += uri.length;
    if (bytes > 10_000_000) throw Error("地图图片数据超过 10 MB，请减少场景或降低底图分辨率。");
    return uri;
  }
  for (const { id, history } of project.rooms) {
    const m = history.scene;
    const pictures: Record<string, string> = {};
    const sheetIds = new Set<number>();
    for (const k of surfaces) for (const tile of m[k]) if (tile) sheetIds.add(rawTile(tile));
    for (const tile of sheetIds) {
      const slot = Math.floor((tile - 1) / sheetStride);
      if (slot === 0 || slot >= 10000) continue;
      const sheet = assets?.sheets[slot];
      if (!sheet || sheet.removed) throw Error("自定义图集已失效");
      const offset = (tile - 1) % sheetStride,
        n = sheet.size;
      canvas.width = canvas.height = n;
      ctx.drawImage(
        await image(sheet),
        (offset % sheet.columns) * n,
        Math.floor(offset / sheet.columns) * n,
        n,
        n,
        0,
        0,
        n,
        n,
      );
      pictures[tile] = encode();
    }
    const ground = m.ground.slice();
    if (m.background) {
      const entry = assets?.images.get(m.background.id);
      if (!entry) throw Error("底图加载失败");
      const img = await decodeImage(entry.blob);
      const n = Math.min(96, m.background.pitch);
      const rect = imageRect(m.background, n);
      const ox = rect.x + (m.origin?.x ?? 0) * n,
        oy = rect.y + (m.origin?.y ?? 0) * n;
      canvas.width = canvas.height = n;
      const cache = new Map<string, number>();
      for (let i = 0; i < ground.length; i++) {
        const x = i % m.width,
          y = Math.floor(i / m.width);
        ctx.clearRect(0, 0, n, n);
        ctx.drawImage(img, ox - x * n, oy - y * n, rect.width, rect.height);
        const encoded = canvas.toDataURL();
        let value = cache.get(encoded);
        if (!value) {
          value = 80_000_001 + i;
          cache.set(encoded, value);
          pictures[value] = encoded;
          bytes += encoded.length;
          if (bytes > 10_000_000) throw Error("底图切分后超过 10 MB，请降低图片尺寸或格数。");
        }
        ground[i] = value;
      }
    }
    const {
      name,
      width,
      height,
      rugs,
      objects,
      props,
      blocked,
      opaque,
      secrets,
      lights,
      spawns,
      weather,
      effect,
    } = m;
    output.push({
      id,
      name,
      width,
      height,
      ground: m.background ? m.ground : ground,
      underlay: m.background ? ground : undefined,
      pictures,
      rugs,
      objects,
      props,
      blocked,
      opaque,
      secrets,
      lights,
      spawns,
      weather,
      effect,
      pawns: m.pawns.filter((p) => !p.player),
      portals: m.portals?.map((p) => ({
        ...p,
        to: destination(project.rooms.find((r) => r.id === p.target)!.history.scene, p.to),
      })),
    });
  }
  return output;
}
