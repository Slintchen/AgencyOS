import { crc32, inflateSync, type Inflate } from "node:zlib";
import png from "pngjs";
import { checkPng } from "../../../../packages/character-pack-format/character-pack-format.js";

const prefix = "data:image/png;base64,";

// pngjs skips unknown ancillary chunks (including APNG) and their CRCs. Check the
// container before decoding, collecting exactly one contiguous IDAT stream.
function imageStream(bytes: Buffer, color: number, depth: number) {
  const parts: Buffer[] = [];
  let ended = false;
  let palette = 0;
  let transparency = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + 8 + size;
    if (
      end + 4 > bytes.length ||
      !/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type) ||
      crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end) ||
      (type === "IHDR" && offset !== 8) ||
      ["acTL", "fcTL", "fdAT"].includes(type)
    )
      return;
    if (type === "IDAT") {
      if (ended) return;
      parts.push(bytes.subarray(offset + 8, end));
    } else if (parts.length) ended = true;
    if (type === "PLTE") {
      if (parts.length || palette || transparency || color === 0 || color === 4) return;
      palette = size / 3;
      if (!size || size % 3 || palette > Math.min(256, 2 ** depth)) return;
    }
    if (type === "tRNS") {
      if (parts.length || transparency || color === 4 || color === 6) return;
      if (color === 3 ? !size || size > palette : size !== (color === 0 ? 2 : 6)) return;
      transparency = true;
    }
    offset = end + 4;
    if (type === "IEND") {
      if (size || offset !== bytes.length || !parts.length) return;
      return Buffer.concat(parts);
    }
  }
}

/** Validate without rewriting the player's sheet or changing its data URL. */
export function isSpritePng(value: string): boolean {
  if (value.length > 420_000 || !value.startsWith(prefix)) return false;
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, "base64");
  // Buffer.from alone accepts whitespace, URL-safe base64 and incorrect padding.
  if (bytes.length < 45 || bytes.toString("base64") !== encoded) return false;
  try {
    const width = bytes.readUInt32BE(16);
    const height = width === 96 ? 160 : 320;
    if (width !== 96 && width !== 192) return false;
    checkPng(bytes, width, height);
    const depth = bytes[24],
      color = bytes[25];
    const channels = [1, 0, 3, 1, 2, 0, 4][color];
    if (!channels || (channels > 1 && depth < 8) || (color === 3 && depth > 8)) return false;
    const stream = imageStream(bytes, color, depth);
    if (!stream?.length) return false;

    // pngjs truncates excess scanline data and inflates Adam7 without a cap.
    // Preflight the same stream: at most 8 bytes/pixel + <2 filter bytes/row.
    // Node 22 typings omit the { info: true } return shape.
    const { buffer, engine } = inflateSync(stream, {
      maxOutputLength: (width * 8 + 2) * height,
      info: true,
    }) as unknown as { buffer: Buffer; engine: Inflate };
    if (engine.bytesWritten !== stream.length) return false;
    const rowBytes = 1 + Math.ceil((width * channels * depth) / 8);
    if (!bytes[28] && buffer.length !== height * rowBytes) return false;
    const decoded = png.PNG.sync.read(bytes, { checkCRC: true });
    return decoded.data.length === width * height * 4;
  } catch {
    return false;
  }
}
