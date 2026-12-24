import { checkSize, tokenFrameSize } from "./pixels";

// Do not read even a slice of an oversized file. Check the binary header, not its extension.
export async function tokenInput(file: File, allowSingle: boolean) {
  if (file.size > 2_000_000) throw Error("PNG 不得超过 2 MB");
  const bytes = new DataView(await file.arrayBuffer());
  if (
    bytes.byteLength < 33 ||
    bytes.getUint32(0) !== 0x89504e47 ||
    bytes.getUint32(4) !== 0x0d0a1a0a ||
    bytes.getUint32(8) !== 13 ||
    bytes.getUint32(12) !== 0x49484452
  )
    throw Error("请选择有效的 PNG 图片。");
  const w = bytes.getUint32(16),
    h = bytes.getUint32(20);
  const single = allowSingle && w === 64 && h === 64;
  if (!single) {
    if (allowSingle && w === h) throw Error("单帧棋子必须是 64×64 像素的 PNG。");
    checkSize(tokenFrameSize(w, h), w, h, false);
  }
  // An animated image can contain many canvases even if the first frame is tiny.
  for (let pos = 33; pos + 12 <= bytes.byteLength;) {
    const length = bytes.getUint32(pos),
      type = bytes.getUint32(pos + 4);
    pos += length + 12;
    if (type === 0x6163544c) throw Error("请使用静态 PNG，不支持动画 PNG。");
    if (type === 0x49454e44 && length === 0 && pos === bytes.byteLength)
      return { single, png: new Blob([bytes], { type: "image/png" }) };
  }
  throw Error("PNG 文件不完整或含有多余数据。");
}
