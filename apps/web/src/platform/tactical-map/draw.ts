import {
  gridStep,
  point,
  sheetStride,
  pawnPosition,
  hitPawn,
  type LayerFlags,
  type Point,
  type Scene,
  type Stamp,
  type Surface,
} from "./model";
import type { Sheet } from "./sheets";
import { rawTile, orientation, footprint, piece } from "./transform";
import { colors } from "./inn";
import { imageRect } from "./background";
import { layout } from "./library";
import { neighborsMask, terrainImage, terrainSlot } from "./terrain";
import { spriteBox, type Step } from "./motion";
import { spawnPalette } from "./spawnGroups";
import { innWall, innWallImage, stoneBrush } from "./walls";

export type Camera = { x: number; y: number; cell: number };
export type Art = {
  innWalls?: HTMLImageElement;
  pictures?: Map<number, HTMLImageElement>;
  portraits: HTMLImageElement;
  sheets: Map<number, Sheet & { image: HTMLImageElement }>;
  actors: Map<string, HTMLImageElement>;
};
export type Overlay = {
  pixelTheme?: "light" | "dark";
  brushLayer?: Surface;
  backdrop?: HTMLImageElement;
  free: boolean;
  continuous: boolean;
  hidden?: LayerFlags;
  /**
   * Draws rally points in their group colours with the group name. `focus` highlights one
   * group and dims the others. Without spawnView every rally point is a plain blue box.
   */
  spawnView?: { focus?: string; colors: ReadonlyMap<string, string> };
  grid: boolean;
  blocked: boolean;
  selection?: import("./editor").Box;
  pawns: boolean;
  cursor: Point | null;
  selected: string;
  ghost: Stamp | null;
  path: Point[] | null;
  label: string;
  /** Pawns partway through a walk, by id. */
  steps?: ReadonlyMap<string, Step>;
  /** Pawns partway through an emote hop (upward offset in cells), by id. */
  hops?: ReadonlyMap<string, number>;
};

export function draw(
  canvas: HTMLCanvasElement,
  map: Scene,
  art: Art,
  camera: Camera,
  overlay: Overlay,
) {
  const ctx = canvas.getContext("2d")!;
  // Older Android browsers can draw the same path with square corners.
  function roundRect(x: number, y: number, width: number, height: number, radius: number) {
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, width, height, radius);
    else ctx.rect(x, y, width, height);
  }
  const ratio = Math.min(2, window.devicePixelRatio);
  const { x: left, y: top, cell: s } = camera;
  const w = map.width * s,
    h = map.height * s;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(left, top);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#202932";
  const pixel = overlay.pixelTheme;
  ctx.shadowColor = pixel ? (pixel === "dark" ? "#070812" : "#1e1a2b") : "#0009";
  ctx.shadowBlur = pixel ? 0 : 26;
  ctx.shadowOffsetX = pixel ? 4 : 0;
  ctx.shadowOffsetY = pixel ? 4 : 8;
  ctx.fillRect(0, 0, w, h);
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  ctx.strokeStyle = pixel ? (pixel === "dark" ? "#6d73ab" : "#1e1a2b") : "#4b535a";
  ctx.strokeRect(-0.5, -0.5, w + 1, h + 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  if (map.background && overlay.backdrop) {
    const rect = imageRect(map.background, s, map.origin);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(overlay.backdrop, rect.x, rect.y, rect.width, rect.height);
    ctx.imageSmoothingEnabled = false;
  }
  function tile(id: number, x: number, y: number, cells?: number[], index = 0) {
    if (!id) return;
    const op = orientation(id);
    if (op) {
      ctx.save();
      ctx.translate(x + s / 2, y + s / 2);
      ctx.rotate(((op % 4) * Math.PI) / 2);
      if (op >= 4) ctx.scale(-1, 1);
      tile(rawTile(id), -s / 2, -s / 2);
      ctx.restore();
      return;
    }
    const picture = art.pictures?.get(id);
    if (picture?.naturalWidth) {
      ctx.drawImage(picture, x, y, s, s);
      return;
    }
    const sheet = art.sheets.get(Math.floor((id - 1) / sheetStride));
    if (!sheet?.image.naturalWidth) return;
    const n = (id - 1) % sheetStride,
      size = sheet.size;
    if (cells && (id <= 50 || id === stoneBrush || innWall(id)) && art.innWalls?.naturalWidth) {
      const wall = innWallImage(art.innWalls, sheet.image, cells, index, map.width);
      if (wall) {
        ctx.drawImage(wall, x, y, s, s);
        return;
      }
    }
    if (Math.floor((id - 1) / sheetStride) === terrainSlot) {
      const mask = cells ? neighborsMask(cells, index, map.width) : 0;
      ctx.drawImage(terrainImage(sheet.image, n, mask), x, y, s, s);
      return;
    }
    ctx.drawImage(
      sheet.image,
      (n % sheet.columns) * size,
      Math.floor(n / sheet.columns) * size,
      size,
      size,
      x,
      y,
      s,
      s,
    );
  }
  const lights: Point[] = [];
  // Resolve the hovered wall against the same layer as the stroke. Do not write
  // this preview into the draft, including the changed corners in adjacent cells.
  const { ghost, cursor, brushLayer } = overlay;
  const hoverWall =
    ghost &&
    cursor &&
    brushLayer &&
    ghost.width === 1 &&
    ghost.height === 1 &&
    !ghost.op &&
    (innWall(ghost.tile) || Math.floor((ghost.tile - 1) / sheetStride) === terrainSlot);
  if (hoverWall) {
    const cells = map[brushLayer].slice();
    cells[cursor.y * map.width + cursor.x] = ghost.tile;
    map = { ...map, [brushLayer]: cells };
  }
  // Only visit visible cells and the light spill just outside the viewport.
  const x0 = Math.max(0, Math.floor(-left / s) - 3),
    y0 = Math.max(0, Math.floor(-top / s) - 3),
    x1 = Math.min(map.width, Math.ceil((canvas.width / ratio - left) / s) + 3),
    y1 = Math.min(map.height, Math.ceil((canvas.height / ratio - top) / s) + 3);
  for (let row = y0; row < y1; row++) {
    for (let col = x0; col < x1; col++) {
      const i = row * map.width + col,
        x = col * s,
        y = row * s;
      if (map.underlay) tile(map.underlay[i], x, y);
      if (
        !map.underlay &&
        !map.background &&
        !overlay.continuous &&
        !map.ground[i] &&
        (col + row) % 2 === 0
      ) {
        ctx.fillStyle = "#263039";
        ctx.fillRect(x, y, s, s);
      }
      if (!overlay.hidden?.ground) tile(map.ground[i], x, y, map.ground, i);
      if (!overlay.hidden?.rugs) tile(map.rugs[i], x, y, map.rugs, i);
      const id = overlay.hidden?.objects ? 0 : map.objects[i];
      tile(id, x, y, map.objects, i);
      if ([17, 24, 35, 40].includes(id)) lights.push({ x: col, y: row });
      if (
        !overlay.hidden?.objects &&
        !id &&
        row > 0 &&
        map.objects[i - map.width] &&
        map.objects[i - map.width] <= 50
      ) {
        ctx.fillStyle = "#26142044";
        ctx.fillRect(x, y, s, Math.ceil(0.14 * s));
      }
      if (!overlay.hidden?.props) tile(map.props[i], x, y, map.props, i);
    }
  }
  for (const p of lights) {
    const x = (p.x + 0.5) * s,
      y = (p.y + 0.5) * s,
      r = 2.15 * s;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, "#ffd88166");
    gradient.addColorStop(0.35, "#ff9e3c33");
    gradient.addColorStop(1, "#ff9e3c00");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  if (overlay.grid) {
    const spacing = s * gridStep(s);
    ctx.beginPath();
    for (let x = 0; x < w; x += spacing) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y < h; y += spacing) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    if (map.background) {
      ctx.strokeStyle = "#10182066";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    ctx.strokeStyle = map.background ? "#ffffff99" : "#fff7cd36";
    ctx.stroke();
  }
  if (overlay.blocked)
    map.blocked.forEach((v, i) => {
      if (!v) return;
      const p = point(map, i),
        x = p.x * s,
        y = p.y * s;
      const r = overlay.selection;
      if (r && (p.x < r.x || p.x >= r.x + r.width || p.y < r.y || p.y >= r.y + r.height)) return;
      ctx.fillStyle = r ? "#ba174449" : "#ba174487";
      ctx.fillRect(x, y, s, s);
      ctx.beginPath();
      ctx.moveTo(x + s * 0.27, y + s * 0.27);
      ctx.lineTo(x + s * 0.73, y + s * 0.73);
      ctx.moveTo(x + s * 0.27, y + s * 0.73);
      ctx.lineTo(x + s * 0.73, y + s * 0.27);
      ctx.strokeStyle = "#ffc0b9";
      ctx.stroke();
    });
  if (map.fog) {
    for (let row = y0; row < y1; row++)
      for (let col = x0; col < x1; col++) {
        const state = map.fog[row * map.width + col];
        if (state === 2) continue;
        ctx.fillStyle = state === 1 ? "#121625a8" : pixel ? "#19192c" : "#0a1019";
        ctx.fillRect(col * s, row * s, s, s);
      }
    const selected = map.pawns.find((p) => p.id === overlay.selected);
    if (selected && !selected.locked && selected.remaining !== undefined) {
      ctx.fillStyle = "#6ffee02e";
      if (selected.range)
        for (const n of selected.range)
          ctx.fillRect((n % map.width) * s, Math.floor(n / map.width) * s, s, s);
      else if (overlay.free && selected.remaining > 0) {
        const pos = pawnPosition(selected, true);
        ctx.beginPath();
        ctx.arc((pos.x + 0.5) * s, (pos.y + 0.5) * s, selected.remaining * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const spawnColor = overlay.spawnView?.colors;
  /** The group name in the corner of a rally point, shortened to fit the cell or left out. */
  function spawnTag(text: string, x: number, y: number, max: number, color: string) {
    ctx.font = 'bold 10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = "left";
    const fits = (t: string) => ctx.measureText(t).width + 6 <= max;
    const chars = Array.from(text);
    let shown = text;
    if (!fits(shown)) {
      while (chars.length > 1 && !fits(chars.join("") + "…")) chars.pop();
      shown = chars.join("") + "…";
      if (!fits(shown)) shown = chars[0];
      if (!fits(shown)) return;
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    roundRect(x, y, ctx.measureText(shown).width + 6, 14, 3);
    ctx.fill();
    ctx.fillStyle = "#0d1319";
    ctx.fillText(shown, x + 3, y + 11);
  }
  {
    for (const i of map.secrets ?? []) {
      ctx.fillStyle = "#d479ff60";
      ctx.fillRect((i % map.width) * s, Math.floor(i / map.width) * s, s, s);
    }
    ctx.save();
    if (map.fog && map.lights?.length) {
      ctx.beginPath();
      for (let row = y0; row < y1; row++) {
        let start = x0;
        for (let col = x0; col <= x1; col++) {
          if (col < x1 && map.fog[row * map.width + col] === 2) continue;
          if (col > start) ctx.rect(start * s, row * s, (col - start) * s, s);
          start = col + 1;
        }
      }
      ctx.clip();
    }
    for (const light of map.lights ?? []) {
      if (!light.on) continue;
      const x = (light.x + 0.5) * s,
        y = (light.y + 0.5) * s,
        r = Math.max(1, light.range * s);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, "#ffd76966");
      grad.addColorStop(1, "#ffdb6900");
      ctx.fillStyle = grad;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      ctx.fillStyle = "#ffe29a";
      ctx.fillRect(x - 3, y - 3, 6, 6);
    }
    ctx.restore();
    for (const p of map.spawns ?? []) {
      if (!spawnColor) {
        ctx.strokeStyle = "#87c7ff";
        ctx.lineWidth = 2;
        ctx.strokeRect(p.x * s + 2, p.y * s + 2, s - 4, s - 4);
        continue;
      }
      // The focused group is solid and filled, the other groups dashed and dimmed.
      // With no focus every group is solid.
      const color = spawnColor.get(p.group) ?? spawnPalette[0],
        focus = overlay.spawnView?.focus,
        lit = p.group === focus,
        dim = focus !== undefined && !lit,
        x = p.x * s,
        y = p.y * s;
      ctx.save();
      ctx.globalAlpha = dim ? 0.62 : 1;
      if (lit) {
        ctx.fillStyle = color + "3d";
        ctx.fillRect(x + 2, y + 2, s - 4, s - 4);
      }
      if (dim) ctx.setLineDash([5, 3]);
      ctx.strokeStyle = "#0a0f15b8";
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 2, y + 2, s - 4, s - 4);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, y + 2, s - 4, s - 4);
      ctx.setLineDash([]);
      spawnTag(p.group, x + 3, y + 3, s - 6, color);
      ctx.restore();
    }
  }
  const mint = "#7cffe0";
  for (const entry of map.portals ?? []) {
    const px = (entry.x + 0.5) * s,
      py = (entry.y + 0.5) * s;
    ctx.save();
    ctx.translate(px, py);
    ctx.fillStyle = "#102b37da";
    ctx.strokeStyle = "#78f5dd";
    ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath();
    roundRect(-s * 0.43, -s * 0.43, s * 0.86, s * 0.86, s * 0.18);
    ctx.fill();
    ctx.stroke();
    ctx.scale(s, s);
    ctx.lineWidth = 0.055;
    ctx.beginPath();
    if (entry.kind === "stairs") {
      ctx.moveTo(-0.27, 0.24);
      for (let j = 0; j < 3; j++) {
        ctx.lineTo(-0.27 + j * 0.18, 0.06 - j * 0.18);
        ctx.lineTo(-0.09 + j * 0.18, 0.06 - j * 0.18);
      }
    } else if (entry.kind === "door") {
      ctx.rect(-0.18, -0.26, 0.36, 0.52);
      ctx.moveTo(0.02, 0);
      ctx.lineTo(0.13, 0);
    } else {
      ctx.arc(0, 0, 0.23, 0, Math.PI * 2);
      ctx.moveTo(-0.08, 0);
      ctx.lineTo(0.08, 0);
    }
    ctx.stroke();
    ctx.restore();
  }
  if (overlay.cursor && !overlay.continuous) {
    const { x, y } = overlay.cursor;
    const ghost = overlay.ghost;
    const dims = ghost ? footprint(ghost) : { width: 1, height: 1 };
    const clipped = ghost?.whole && (x + dims.width > map.width || y + dims.height > map.height);
    if (ghost && !hoverWall && !clipped) {
      ctx.globalAlpha = 0.72;
      for (let j = 0; j < dims.height; j++)
        for (let i = 0; i < dims.width; i++) tile(piece(ghost, i, j), (x + i) * s, (y + j) * s);
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = clipped || overlay.path === null ? "#ff7d70" : mint;
    const inset = s < 4 ? 0 : 1;
    ctx.lineWidth = s < 4 ? 1 : 2;
    ctx.strokeRect(
      x * s + inset,
      y * s + inset,
      dims.width * s - 2 * inset,
      dims.height * s - 2 * inset,
    );
  }
  if (overlay.path && overlay.path.length > 0) {
    ctx.beginPath();
    for (const p of overlay.path) ctx.lineTo((p.x + 0.5) * s, (p.y + 0.5) * s);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "#16252eae";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = mint;
    ctx.lineWidth = 3;
    ctx.stroke();
    for (const p of overlay.path) {
      ctx.beginPath();
      ctx.arc((p.x + 0.5) * s, (p.y + 0.5) * s, 3, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
    }
  }
  ctx.restore(); // A sprite may extend above the first row.
  function label(text: string, p: Point, accent: string, top = p.y * s) {
    ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
    ctx.textAlign = "center";
    const length = ctx.measureText(text).width + 16;
    const x = Math.max(length / 2, Math.min((p.x + 0.5) * s, w - length / 2)),
      y = top < 28 ? (p.y + 1) * s + 2 : top - 26;
    ctx.fillStyle = "#10191ff2";
    ctx.beginPath();
    roundRect(x - length / 2, y, length, 21, 5);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillText(text, x, y + 15);
  }
  for (const a of map.marks ?? []) {
    const x = (a.x + 0.5) * s,
      y = (a.y + 0.5) * s;
    ctx.save();
    ctx.strokeStyle = "#ffda78";
    ctx.fillStyle = "#ffda78";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
    if (a.to) {
      const dx = (a.to.x - a.x) * s,
        dy = (a.to.y - a.y) * s;
      ctx.beginPath();
      if (a.kind === "circle") ctx.arc(x, y, Math.hypot(dx, dy), 0, Math.PI * 2);
      else if (a.kind === "rect") ctx.rect(x, y, dx, dy);
      else {
        ctx.translate(x + dx, y + dy);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.moveTo(-Math.hypot(dx, dy), 0);
        ctx.lineTo(0, 0);
        ctx.lineTo(-9, -5);
        ctx.moveTo(0, 0);
        ctx.lineTo(-9, 5);
      }
      ctx.stroke();
    }
    ctx.restore();
    if (a.text) label(a.text, a, "#ffda78");
  }
  if (overlay.pawns) {
    const hover =
      overlay.cursor && !overlay.ghost
        ? hitPawn(map, overlay.cursor, overlay.continuous, overlay.selected)
        : undefined;
    const positions = map.pawns.map((pawn) => ({
      pawn,
      pos: overlay.steps?.get(pawn.id) ?? pawnPosition(pawn, overlay.free),
    }));
    const labels: Array<() => void> = [];
    for (const { pawn, pos } of positions.sort((a, b) => a.pos.y - b.pos.y)) {
      const x = pos.x * s,
        y = pos.y * s,
        hopCells = overlay.hops?.get(pawn.id) ?? 0,
        hopPx = hopCells * s,
        active = overlay.selected === pawn.id;
      const accent = colors[pawn.portrait];
      const sprite = pawn.sprite ? art.actors.get(pawn.sprite) : undefined;
      let labelTop = y - hopPx;
      ctx.save();
      if (pawn.hidden) ctx.globalAlpha = 0.65;
      if (sprite?.naturalWidth) {
        // Both generated styles occupy 3 columns × 5 rows. A mini pixel covers
        // two pixels of the standard LPC canvas; use its native source rectangle.
        const frame = sprite.naturalWidth / 3;
        const { anchor } = layout;
        const step = overlay.steps?.get(pawn.id);
        const row = pawn.down ? layout.down[1] : (step?.row ?? pawn.facing ?? 0);
        const column = pawn.down ? layout.down[0] : (step?.column ?? 1);
        // A whole-map overview needs miniatures, not unrelated classic tokens.
        const box = spriteBox(
          { x: left + x + s / 2, y: top + y + s },
          s,
          ratio,
          layout.frame,
          anchor[1],
        );
        if (s * ratio < 32) {
          box.size = Math.round((s * ratio * 4) / 3) / ratio;
          box.left = Math.round((left + x + s / 2 - box.size / 2) * ratio) / ratio;
          box.top =
            Math.round((top + y + s - (box.size * anchor[1]) / layout.frame) * ratio) / ratio;
        }
        const shadowScale = Math.max(0.65, 1 - hopCells * 0.65);
        ctx.beginPath();
        ctx.ellipse(
          x + s / 2,
          y + s * 0.93,
          s * 0.36 * shadowScale,
          s * 0.11 * shadowScale,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = "#10151caa";
        ctx.fill();
        ctx.lineWidth = active ? 2 : 1;
        ctx.strokeStyle = active ? "#fff" : accent;
        ctx.stroke();
        ctx.drawImage(
          sprite,
          column * frame,
          row * frame,
          frame,
          frame,
          box.left - left,
          box.top - top - hopPx,
          box.size,
          box.size,
        );
        labelTop = Math.min(y - hopPx, box.top - top - hopPx + box.size * 0.14);
      } else {
        ctx.beginPath();
        ctx.arc(x + s * 0.5, y - hopPx + s * 0.5, s * 0.47, 0, Math.PI * 2);
        ctx.fillStyle = "#13202cce";
        ctx.fill();
        ctx.lineWidth = active ? 3 : 2;
        ctx.strokeStyle = active ? "white" : accent;
        ctx.shadowColor = accent;
        ctx.shadowBlur = active ? 10 : 3;
        ctx.stroke();
        ctx.shadowBlur = 0;
        if (art.portraits.naturalWidth) {
          // The four classic portraits have no down frame. Lay just the figure on its
          // side; the selection ring, name, bars and hit target stay in the same cell.
          ctx.save();
          ctx.translate(x + s * 0.5, y - hopPx + s * (pawn.down ? 0.56 : 0.41));
          if (pawn.down) ctx.rotate(-Math.PI / 2);
          ctx.drawImage(
            art.portraits,
            pawn.portrait * 32,
            0,
            32,
            32,
            -s * 0.48,
            -s * 0.48,
            s * 0.96,
            s * 0.96,
          );
          ctx.restore();
        }
      }
      if (pawn.icon) {
        const glyph: Record<string, string> = {
          skull: "☠︎",
          heart: "♥︎",
          sleep: "zZ",
          music: "♪",
          anger: "✦",
          spiral: "◎",
          sweat: "◒",
          dots: "…",
        };
        const text = glyph[pawn.icon] ?? pawn.icon;
        const bx = x + s * 0.5,
          by = labelTop - 16;
        ctx.save();
        ctx.shadowColor = "#00000055";
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#1c2430";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        roundRect(bx - 13, by - 11, 26, 20, 8);
        ctx.fill();
        ctx.stroke();
        ctx.shadowColor = "transparent";
        ctx.beginPath();
        ctx.moveTo(bx - 4, by + 8);
        ctx.lineTo(bx, by + 14);
        ctx.lineTo(bx + 4, by + 8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle =
          pawn.icon === "!" || pawn.icon === "heart" || pawn.icon === "anger"
            ? "#d92638"
            : pawn.icon === "?" || pawn.icon === "sweat"
              ? "#2563eb"
              : "#1c2430";
        ctx.font = "900 14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, bx, by - 1);
        ctx.restore();
      }
      for (const [idx, bar] of (pawn.bars ?? []).slice(0, 3).entries()) {
        const colors: Record<string, string> = {
          red: "#fe7279",
          blue: "#68b4ff",
          green: "#52d89e",
          gold: "#f3cd69",
          purple: "#be94fc",
        };
        ctx.fillStyle = "#12202c";
        ctx.fillRect(x, y + s + idx * 4, s, 4);
        ctx.fillStyle = colors[bar.color] ?? colors.red;
        ctx.fillRect(
          x,
          y + s + idx * 4,
          s * Math.max(0, Math.min(1, bar.current / Math.max(1, bar.max))),
          3,
        );
      }
      if (pawn.hidden || (map.fog ? pawn.held : pawn.locked)) {
        ctx.font = "bold 11px sans-serif";
        ctx.fillStyle = "#12151e";
        ctx.fillRect(x + s - 15, y + s - 15, 15, 15);
        ctx.fillStyle = "white";
        ctx.textAlign = "center";
        ctx.fillText(pawn.hidden ? "隐" : "锁", x + s - 8, y + s - 3);
      }
      ctx.restore();
      if (active || hover === pawn) labels.push(() => label(pawn.name, pos, accent, labelTop));
    }
    for (const show of labels) show();
  }
  // A pawn standing on the point has its own name label there.
  const spawnHover =
    spawnColor &&
    cursor &&
    !(overlay.pawns && hitPawn(map, cursor, overlay.continuous, overlay.selected)) &&
    map.spawns?.find((p) => p.x === cursor.x && p.y === cursor.y);
  if (overlay.label && cursor && !hitPawn(map, cursor, overlay.continuous, overlay.selected))
    label(overlay.label, cursor, overlay.path ? mint : "#ffada4");
  else if (spawnHover)
    label(
      `集结点 · ${spawnHover.group}`,
      spawnHover,
      spawnColor.get(spawnHover.group) ?? spawnPalette[0],
    );
  ctx.restore();
}
