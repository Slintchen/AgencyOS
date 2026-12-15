import { zlibSync } from "fflate";
const signatures = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function crc32(data: Uint8Array) {
  let n = 0xffffffff;
  for (const b of data) n = crcTable[(n ^ b) & 255] ^ (n >>> 8);
  return (n ^ 0xffffffff) >>> 0;
}
function join(...arrays: Uint8Array[]) {
  const out = new Uint8Array(arrays.reduce((n, v) => n + v.length, 0));
  let offset = 0;
  for (const v of arrays) {
    out.set(v, offset);
    offset += v.length;
  }
  return out;
}
function chunk(type: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12),
    v = new DataView(bytes.buffer);
  v.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  v.setUint32(8 + data.length, crc32(bytes.subarray(4, 8 + data.length)));
  return bytes;
}
// Private ancillary, unsafe to copy when the visible picture is edited.
const cardType = "agPK";
export function embed(png: Uint8Array, archive: Uint8Array) {
  return join(png.subarray(0, -12), chunk(cardType, archive), png.subarray(-12));
}
export function extract(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let payload: Uint8Array | undefined;
  if (signatures.every((b, i) => bytes[i] === b)) {
    for (let i = 8; i + 12 <= bytes.length;) {
      const end = i + 8 + view.getUint32(i);
      if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== view.getUint32(end))
        throw Error("分享卡损坏，请重新发送原文件。");
      const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
      if (type === cardType) {
        if (payload) throw Error("分享卡包含多个素材包。");
        payload = bytes.slice(i + 8, end);
      }
      if (type === "IEND") {
        if (payload && end + 4 === bytes.length) return payload;
        break;
      }
      i = end + 4;
    }
  }
  throw Error("没有可读取的角色卡数据。请发送原图或文件，或改用 .charpack。");
}
export function bounds(rgba: Uint8ClampedArray, w: number, h: number) {
  let x = w,
    y = h,
    r = -1,
    b = -1;
  for (let i = 0; i < w * h; i++)
    if (rgba[i * 4 + 3]) {
      const px = i % w,
        py = Math.floor(i / w);
      x = Math.min(x, px);
      y = Math.min(y, py);
      r = Math.max(r, px);
      b = Math.max(b, py);
    }
  return r < 0 ? { x: 0, y: 0, w: 1, h: 1 } : { x, y, w: r + 1 - x, h: b + 1 - y };
}
// An exact RGBA palette, never quantize an outline or a translucent edge.
export function indexedPng(data: Uint8ClampedArray, w: number, h: number) {
  const entries = new Map<number, number>(),
    rgb: number[] = [],
    alpha: number[] = [];
  const rows = new Uint8Array((w + 1) * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4,
      key = (data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3];
    let index = entries.get(key);
    if (index === undefined) {
      index = entries.size;
      if (index === 256) return;
      entries.set(key, index);
      rgb.push(data[p], data[p + 1], data[p + 2]);
      alpha.push(data[p + 3]);
    }
    rows[i + Math.floor(i / w) + 1] = index;
  }
  const header = new Uint8Array(13),
    view = new DataView(header.buffer);
  view.setUint32(0, w);
  view.setUint32(4, h);
  header[8] = 8;
  header[9] = 3;
  return join(
    signatures,
    chunk("IHDR", header),
    chunk("PLTE", Uint8Array.from(rgb)),
    chunk("tRNS", Uint8Array.from(alpha)),
    chunk("IDAT", zlibSync(rows)),
    chunk("IEND", new Uint8Array()),
  );
}
