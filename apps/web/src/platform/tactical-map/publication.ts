import type { Project, Room } from "./scenes";
import { destination } from "./editor";
import { rawTile } from "./transform";
import { sheetStride, surfaces } from "./model";
import type { Sheet } from "./sheets";
import { decodeImage, imageRect } from "./background";
import type { parseMap } from "./projectFile";

// Project files may contain extra local fields even on a nested light, portal or pawn.
// Both publication modes use this allowlist, never a spread of the source objects.
export function publishScene(project: Project, { id, history }: Room) {
  const m = history.scene;
  const lights = m.lights?.map(({ x, y, range, angle, facing, on }) => ({
    x,
    y,
    range,
    angle,
    facing,
    on,
  }));
  const spawns = m.spawns?.map(({ x, y, group }) => ({ x, y, group }));
  const portals = m.portals?.map(({ x, y, kind, name, target, to }) => {
    const room = project.rooms.find((r) => r.id === target);
    if (!room) throw Error(`「${m.name}」的传送点「${name}」缺少目标场景`);
    return {
      x,
      y,
      kind,
      name,
      target,
      to: destination(room.history.scene, { x: to.x, y: to.y }),
    };
  });
  return {
    id,
    name: m.name,
    width: m.width,
    height: m.height,
    ground: m.ground,
    rugs: m.rugs,
    objects: m.objects,
    props: m.props,
    blocked: m.blocked,
    ...(m.opaque && { opaque: m.opaque }),
    ...(m.secrets && { secrets: m.secrets }),
    ...(lights && { lights }),
    ...(spawns && { spawns }),
    ...(portals && { portals }),
    ...(m.weather && { weather: m.weather }),
    ...(m.effect && { effect: m.effect }),
    pawns: m.pawns
      .filter((p) => !p.player)
      .map(({ id, name, x, y, portrait, hidden, sprite, down }) => ({
        id,
        name,
        x,
        y,
        portrait,
        hidden,
        ...(sprite !== undefined && { sprite }),
        ...(down !== undefined && { down }),
      })),
  };
}

// Publish individual raster cells, never an atlas or source image containing unrevealed locations.
export async function publication(
  project: Project,
  assets?: Awaited<ReturnType<typeof parseMap>>,
  eventTiles?: ReadonlyMap<string, ReadonlySet<number>>,
) {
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
  let surface: HTMLCanvasElement | undefined;
  function raster(n: number) {
    const canvas = (surface ??= document.createElement("canvas"));
    canvas.width = canvas.height = n;
    return { canvas, ctx: canvas.getContext("2d")! };
  }
  function encode(canvas: HTMLCanvasElement) {
    const uri = canvas.toDataURL();
    bytes += uri.length;
    if (bytes > 10_000_000) throw Error("地图图片数据超过 10 MB，请减少场景或降低底图分辨率。");
    return uri;
  }
  for (const room of project.rooms) {
    const m = room.history.scene;
    const pictures: Record<string, string> = {};
    // Include event-only props in their destination scene, not in a map-only publish.
    const sheetIds = new Set(eventTiles?.get(room.id));
    for (const k of surfaces) for (const tile of m[k]) if (tile) sheetIds.add(rawTile(tile));
    for (const tile of sheetIds) {
      const slot = Math.floor((tile - 1) / sheetStride);
      if (slot === 0 || slot >= 10000) continue;
      const sheet = assets?.sheets[slot];
      if (!sheet || sheet.removed || (tile - 1) % sheetStride >= sheet.rows * sheet.columns)
        throw Error(`「${m.name}」的自定义图块 ${tile} 不存在，请检查图集与事件摆件`);
      const offset = (tile - 1) % sheetStride,
        n = sheet.size;
      const { canvas, ctx } = raster(n);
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
      pictures[tile] = encode(canvas);
    }
    let underlay: number[] | undefined;
    if (m.background) {
      const entry = assets?.images.get(m.background.id);
      if (!entry) throw Error("底图加载失败");
      const img = await decodeImage(entry.blob);
      // Canvas dimensions are integral; use exactly the same stride for slice origins.
      const n = Math.min(96, Math.ceil(Math.max(m.background.pitch, m.background.pitchY ?? 0)));
      const rect = imageRect(m.background, n, m.origin);
      const { canvas, ctx } = raster(n);
      underlay = [];
      const cache = new Map<string, number>();
      for (let i = 0; i < m.ground.length; i++) {
        const x = i % m.width,
          y = Math.floor(i / m.width);
        ctx.clearRect(0, 0, n, n);
        ctx.drawImage(img, rect.x - x * n, rect.y - y * n, rect.width, rect.height);
        const encoded = canvas.toDataURL();
        let value = cache.get(encoded);
        if (!value) {
          value = 80_000_001 + i;
          cache.set(encoded, value);
          pictures[value] = encoded;
          bytes += encoded.length;
          if (bytes > 10_000_000) throw Error("底图切分后超过 10 MB，请降低图片尺寸或格数。");
        }
        underlay.push(value);
      }
    }
    output.push({ ...publishScene(project, room), ...(underlay && { underlay }), pictures });
  }
  return output;
}
