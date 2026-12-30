import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const br = promisify(brotliCompress);
const gz = promisify(gzip);
type Encoding = "br" | "gzip" | "identity";

// Only compress public, immutable-in-memory package bytes, never dynamic responses.
export function selectEncoding(
  header: string | undefined,
  type: string,
  size: number,
): Encoding | undefined {
  if (!header) return "identity";
  const quality = new Map<string, number>();
  for (const part of header.toLowerCase().split(",")) {
    const [token, weight] = part.trim().split(/\s*;\s*/, 2);
    const q = weight === undefined ? 1 : Number(weight.replace(/^q\s*=\s*/, ""));
    quality.set(token, q >= 0 && q <= 1 ? q : 0);
  }
  const wildcard = quality.get("*");
  const identity = quality.get("identity") ?? (wildcard === 0 ? 0 : 1);
  if (identity && (size < 1024 || !/^(text\/|application\/json|image\/svg)/.test(type)))
    return "identity";
  const brotli = quality.get("br") ?? wildcard ?? 0;
  const gzip = quality.get("gzip") ?? wildcard ?? 0;
  if (brotli > 0 && brotli >= gzip && brotli >= (quality.get("identity") ?? 0)) return "br";
  if (gzip > 0 && gzip >= (quality.get("identity") ?? 0)) return "gzip";
  return identity ? "identity" : undefined;
}

// A replacement package has new Buffers. No global path cache, no stale reads,
// and concurrent cold requests for the same representation share one worker job.
const variants = new WeakMap<Buffer, Partial<Record<Encoding, Promise<Buffer>>>>();
export function encodeStatic(file: Buffer, encoding: Encoding) {
  if (encoding === "identity") return file;
  let row = variants.get(file);
  if (!row) {
    row = {};
    variants.set(file, row);
  }
  const cached = row[encoding];
  if (cached) return cached;
  const result =
    encoding === "br"
      ? br(file, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
      : gz(file, { level: 6 });
  row[encoding] = result;
  result.catch(() => {
    delete row[encoding];
  });
  return result;
}
