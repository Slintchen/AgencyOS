// The original 32px workshop. Indices are saved in scene recipes, so keep option order stable.
const names = ["碎发", "长发", "高马尾", "短卷发"],
  head = ["无", "旅帽", "礼帽", "发带"],
  wear = ["旅行装", "西装", "长袍", "工装"],
  extra = ["无", "圆眼镜", "雀斑", "胡须"];
const dyes = [
  "30475b",
  "784735",
  "c56b3f",
  "e5ae57",
  "d8dfe2",
  "ad5269",
  "9059b6",
  "397798",
  "20876d",
  "b53b43",
];
const skin = ["ffddba", "ffc38c", "e49b68", "ba704e", "90503d", "683a32"];
export const miniOptions = [names, head, wear, extra, skin, dyes, dyes, dyes];
export const miniPresets = [
  [0, 1, 0, 0, 1, 1, 8, 3],
  [2, 3, 2, 0, 0, 3, 7, 4],
  [3, 0, 3, 3, 2, 0, 9, 3],
  [1, 2, 1, 1, 0, 4, 6, 3],
  [1, 0, 0, 2, 3, 5, 0, 8],
  [0, 0, 1, 1, 4, 0, 7, 9],
];
const tone = (hex: string, k: number) =>
  hex
    .match(/../g)!
    .map((s) =>
      Math.max(0, Math.min(255, Math.round(parseInt(s, 16) * k)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
function sprite(
  ctx: CanvasRenderingContext2D,
  values: readonly number[],
  d: number,
  step: number,
  down = false,
  omit?: string,
) {
  const [style, headwear, outfit, detail, sk, hc, cc, ac] = values,
    plain = omit === "base",
    noHair = plain || omit === "hair",
    hat = omit === "hat" || noHair ? 0 : headwear,
    feature = plain || omit === "face" ? 0 : detail,
    side = d === 1 || d === 2,
    back = d === 3;
  const ink = "211c2c",
    face = skin[sk],
    shade = tone(face, 0.78),
    hair = noHair ? face : dyes[hc],
    hl = tone(hair, 1.32),
    hd = tone(hair, 0.62),
    coat = dyes[cc],
    edge = tone(coat, 1.34),
    deep = tone(coat, 0.56),
    trim = dyes[ac],
    gold = "ffcf70",
    white = "fff5d5";
  const box = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = "#" + c;
    ctx.fillRect(x, y, w, h);
  };
  function border(x: number, y: number, w: number, h: number, c: string) {
    box(x, y, w, h, ink);
    box(x + 1, y + 1, w - 2, h - 2, c);
  }
  function ball(x: number, y: number, w: number, h: number, c: string) {
    box(x + 2, y, w - 4, h, c);
    box(x, y + 2, w, h - 4, c);
    box(x + 1, y + 1, w - 2, h - 2, c);
  }
  ctx.save();
  if (d === 2) {
    ctx.translate(32, 0);
    ctx.scale(-1, 1);
  }
  const bob = step === 0 ? 0 : -1;
  for (const n of [-1, 1]) {
    const x = side ? 13 + n * (step * 3 + 1) : 13 + n * 4,
      lift = n * step > 0 ? 2 : 0;
    border(x, 23 - lift, 6, 8, "533442");
    box(x + 1, 28 - lift, 4, 1, "a5694f");
    box(x + 1, 24 - lift, 4, 2, deep);
  }
  ctx.translate(0, bob);
  if (style === 1 && !noHair) {
    ball(5, 8, 22, 17, ink);
    ball(6, 9, 20, 15, hd);
    box(7, 15, 2, 8, hair);
    box(23, 15, 2, 8, hair);
  }
  if (style === 2 && !back && !noHair) {
    ball(20, 5 + step, 10, 13, ink);
    ball(21, 6 + step, 8, 11, hair);
    box(26, 9 + step, 2, 5, hl);
    box(22, 6, 2, 6, trim);
  }
  const bodyX = side ? 10 : 8,
    bw = side ? 12 : 16;
  if (plain || omit === "top") {
    border(bodyX, 16, bw, 11, "9da7b4");
    if (side) border(14 + step * 3, 19, 5, 8, face);
    else {
      border(5, 19 + step, 5, 8, face);
      border(22, 19 - step, 5, 8, face);
    }
  } else {
    border(bodyX, 16, bw, 11, deep);
    box(bodyX + 2, 17, bw - 4, 8, coat);
    box(bodyX + 1, 20, 1, 5, edge);
    if (outfit === 2) {
      border(bodyX - 1, 22, bw + 2, 6, coat);
      box(bodyX, 26, bw, 1, trim);
    }
    if (!back) {
      const x = side ? 11 : 15;
      if (outfit === 1) {
        box(x - 2, 18, 6, 4, white);
        box(x - 1, 21, 4, 2, white);
        box(x, 20, 2, 6, trim);
      }
      if (outfit === 3) {
        box(bodyX + 2, 19, bw - 4, 5, deep);
        box(x, 21, 3, 2, trim);
        box(bodyX + 1, 24, bw - 2, 1, ink);
      }
      if (outfit === 0 || outfit === 2) {
        box(x, 19, 2, 7, trim);
        box(bodyX + 1, 24, bw - 2, 1, ink);
        box(x, 24, 2, 1, gold);
      }
    } else {
      box(12, 19, 8, 6, deep);
      box(14, 21, 4, 2, trim);
    }
    function hand(x: number, y: number) {
      border(x, y, 5, 8, coat);
      box(x + 1, y + 1, 3, 2, edge);
      box(x + 1, y + 4, 3, 1, trim);
      box(x + 1, y + 5, 3, 2, face);
    }
    if (side) hand(14 + step * 3, 19);
    else {
      hand(5, 19 + step);
      hand(22, 19 - step);
    }
    if (outfit === 0) {
      box(8, 18, 16, 3, trim);
      box(side ? 21 : 18, 20, 4, 3, trim);
      box(10, 19, 7, 1, tone(trim, 1.28));
    }
  }
  const x = side ? 6 : 5,
    w = side ? 20 : 22;
  ball(x, 4, w, 15, ink);
  ball(x + 1, 5, w - 2, 13, hair);
  if (!back) {
    const fx = side ? 5 : 7,
      fw = side ? 14 : 18;
    ball(fx - 1, 8, fw + 2, 12, ink);
    ball(fx, 9, fw, 10, shade);
    ball(fx, 9, fw, 9, face);
    for (const eye of side ? [8] : [10, 20]) {
      if (down) box(eye - 1, 14, 4, 1, ink);
      else {
        box(eye, 12, 2, 4, ink);
        box(eye, 12, 1, 1, white);
      }
      box(eye - 1, 11, 3, 1, hd);
      if (feature === 1) {
        box(eye - 2, 12, 6, 1, ink);
        box(eye - 2, 16, 6, 1, ink);
        box(eye - 2, 12, 1, 4, ink);
        box(eye + 3, 12, 1, 4, ink);
      }
      if (feature === 2) {
        box(eye - 1, 16, 1, 1, hd);
        box(eye + 2, 17, 1, 1, hd);
      }
    }
    if (feature === 1) box(side ? 11 : 14, 13, side ? 7 : 4, 1, ink);
    if (feature === 3) {
      box(side ? 6 : 11, 16, side ? 7 : 10, 2, hd);
      box(side ? 7 : 13, 18, 6, 2, hair);
    } else box(side ? 7 : 15, 17, 2, 1, "995046");
    if (side) {
      box(16, 8, 8, 9, hair);
      box(18, 13, 4, 4, shade);
      box(18, 13, 3, 3, face);
      if (!noHair) box(21, 9, 2, 4, hl);
    }
  } else if (!noHair) {
    ball(6, 6, 20, 14, hd);
    ball(6, 5, 20, 13, hair);
    box(9, 13, 2, 5, hd);
    box(19, 14, 2, 5, hd);
  }
  if (noHair) {
    ctx.restore();
    return;
  }
  ball(6, 3, 20, 7, ink);
  ball(7, 4, 18, 6, hair);
  if (style === 3) {
    for (let i = 0; i < 5; i++) {
      ball(5 + i * 4, 4 + (i % 2), 6, 6, hair);
      box(6 + i * 4, 5 + (i % 2), 3, 1, hl);
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const start = side ? 5 : 7;
      box(start + i * 3, 6, 3, style === 1 ? 6 - i : 3 + [0, 2, 0, 1, 2][i], hair);
      box(start + i * 3, 5 + (i % 2), 2, 1, hl);
    }
  }
  if (style === 1 && !side) {
    box(6, 9, 3, 10, hair);
    box(23, 9, 3, 10, hair);
    box(6, 11, 1, 6, hl);
    box(23, 11, 1, 6, hl);
  }
  if (style === 2 && back) {
    ball(12 + step, 6, 9, 15, ink);
    ball(13 + step, 7, 7, 13, hair);
    box(14 + step, 9, 2, 7, hl);
    box(12, 7, 9, 2, trim);
  }
  if (hat === 1) {
    ball(5, 3, 22, 6, ink);
    ball(7, 3, 18, 5, coat);
    box(10, 2, 11, 2, ink);
    box(11, 3, 9, 1, edge);
    box(5, 7, 22, 2, ink);
    box(6, 7, 20, 1, trim);
    if (!back) {
      box(side ? 3 : 14, 8, side ? 9 : 12, 2, deep);
      box(side ? 13 : 21, 5, 2, 3, gold);
    }
  }
  if (hat === 2) {
    border(8, 1, 16, 8, deep);
    box(10, 2, 3, 4, coat);
    box(9, 6, 14, 2, trim);
    box(3, 8, 26, 2, ink);
    box(5, 8, 22, 1, coat);
  }
  if (hat === 3) {
    box(6, 7, 20, 2, trim);
    box(18, 6, 6, 4, white);
    box(19, 5, 3, 6, white);
    box(20, 7, 2, 2, gold);
  }
  ctx.restore();
}

export const miniPrefix = "mini1:";
export function miniRecipe(look: readonly number[]) {
  return miniPrefix + look.join(":");
}
export function decodeMini(key?: string) {
  if (!key?.startsWith(miniPrefix)) return;
  const fields = key.slice(miniPrefix.length).split(":");
  if (
    fields.length !== miniOptions.length ||
    fields.some((v, i) => !/^\d$/.test(v) || Number(v) >= miniOptions[i].length)
  )
    return;
  return fields.map(Number);
}

// PNG exports retain the original 3×4 layout. Only the in-game sheet adds the down row.
export function miniSheet(
  look: readonly number[],
  format: "token" | "walk" | "board",
  omit?: string,
) {
  const canvas = document.createElement("canvas");
  canvas.width = format === "token" ? 32 : 96;
  canvas.height = format === "token" ? 32 : format === "walk" ? 128 : 160;
  const ctx = canvas.getContext("2d")!;
  if (format === "token") sprite(ctx, look, 0, 0);
  else {
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 3; x++) {
        ctx.save();
        ctx.translate(x * 32, y * 32);
        sprite(ctx, look, y, x - 1, false, omit);
        ctx.restore();
      }
    if (format === "board") {
      ctx.save();
      ctx.translate(64, 128);
      ctx.rotate(Math.PI / 2);
      sprite(ctx, look, 0, 0, true, omit);
      ctx.restore();
    }
  }
  return canvas.toDataURL("image/png");
}
