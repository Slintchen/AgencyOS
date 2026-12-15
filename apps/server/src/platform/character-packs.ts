import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { Binary, type Db } from "mongodb";
import { fromBufferPromise } from "yauzl";
import { zipSync } from "fflate";
import png from "pngjs";
import type { FastifyInstance } from "fastify";
import { ApiError } from "./errors.js";
import { sharingSchema } from "./admin-contract.js";
import {
  checkEntry,
  checkPng,
  expandedLimit,
  officialId,
  packLimit,
  readLayers,
  readManifest,
  sheetSize,
  validId,
  type PackInfo,
} from "../../../../packages/character-pack-format/character-pack-format.js";

const bad = () =>
  new ApiError(
    400,
    "CHARPACK_INVALID",
    "请检查根目录 manifest.json、部件路径和 PNG 尺寸。仅支持自制源 ZIP。",
  );
const tooBig = () =>
  new ApiError(413, "CHARPACK_LIMIT", "素材包限 8 MiB，展开后 24 MiB，最多 512 项。");
const missing = () => new ApiError(404, "CHARPACK_MISSING", "该平台素材包已移除。");
const reserved = () =>
  new ApiError(409, "CHARPACK_RESERVED", "AgencyOS-64px 随平台内置，不能覆盖或下架。");
// Fixed local DOS ZIP timestamp, so published identities don't drift with time or timezone.
const zipOptions = { level: 0, mtime: new Date(2000, 0, 1) } as const;
export async function inspectPack(bytes: Buffer) {
  if (bytes.length > packLimit) throw tooBig();
  try {
    const files = new Map<string, Buffer>();
    const zip = await fromBufferPromise(bytes, { strictFileNames: true, validateEntrySizes: true });
    try {
      if (zip.entryCount > 512) throw tooBig();
      let total = 0;
      for await (const e of zip.eachEntry()) {
        const dir = e.fileName.endsWith("/");
        const path = dir ? e.fileName.slice(0, -1) : e.fileName;
        checkEntry(path, e.uncompressedSize);
        if (e.isEncrypted() || files.has(path) || (dir && e.uncompressedSize)) throw bad();
        if (dir) continue;
        if ((total += e.uncompressedSize) > expandedLimit) throw tooBig();
        const chunks: Buffer[] = [];
        for await (const chunk of await zip.openReadStreamPromise(e)) chunks.push(chunk);
        const data = Buffer.concat(chunks);
        if (data.length !== e.uncompressedSize || crc32(data) !== e.crc32) throw bad();
        files.set(path, data);
      }
    } finally {
      zip.close();
    }
    const manifest = readManifest(files.get("manifest.json"));
    files.delete("manifest.json");
    const [w, h] = sheetSize(manifest);
    // Publish only decoded pixels and declared metadata, never the original container or hidden chunks.
    const output: Record<string, Uint8Array> = {
      "manifest.json": Buffer.from(JSON.stringify(manifest)),
    };
    let size = 0;
    for (const layer of readLayers(manifest, [...files.keys()])) {
      const data = files.get(layer.path)!;
      checkPng(data, w, h);
      const image = png.PNG.sync.read(data, { checkCRC: true });
      if (image.width !== w || image.height !== h) throw bad();
      if (!layer.mask) {
        if (
          layer.type === "Body" &&
          !image.data.some((a, i) => i % 4 === 3 && a > 0 && i < w * 4 * (w / 3) * 4)
        )
          throw bad();
        if (
          h === 320 &&
          image.data.some(
            (a, i) =>
              i % 4 === 3 && a > 0 && i >= w * 256 * 4 && Math.floor(((i / 4) % w) / 64) !== 1,
          )
        )
          throw bad();
      }
      const clean = png.PNG.sync.write(image);
      if ((size += clean.length) > expandedLimit) throw tooBig();
      output[layer.path] = clean;
    }
    const archive = Buffer.from(zipSync(output, zipOptions));
    if (archive.length > packLimit) throw tooBig();
    return {
      info: {
        ...manifest,
        size: archive.length,
        sha256: createHash("sha256").update(archive).digest("hex"),
      },
      archive,
    };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw bad();
  }
}
function packView({
  id,
  name,
  author,
  format,
  license,
  art,
  redistributable,
  size,
  sha256,
}: PackInfo): PackInfo {
  return { id, name, author, format, license, art, redistributable, size, sha256 };
}
async function readOfficialPack() {
  // The asset directory is a sibling of both src and dist and ships in server releases.
  const root = fileURLToPath(
    new URL(`../../assets/character-packs/${officialId}/`, import.meta.url),
  );
  const files: Record<string, Uint8Array> = {
    "manifest.json": await readFile(join(root, "manifest.json")),
  };
  const groups = await readdir(join(root, "parts"));
  for (const group of groups.sort()) {
    const dir = join(root, "parts", group);
    for (const name of (await readdir(dir)).sort())
      files[`parts/${group}/${name}`] = await readFile(join(dir, name));
  }
  const pack = await inspectPack(Buffer.from(zipSync(files, zipOptions)));
  if (pack.info.id !== officialId || pack.info.format !== "AgencyOS")
    throw Error("The built-in AgencyOS-64px pack has an invalid manifest.");
  return pack;
}
let officialPack: ReturnType<typeof readOfficialPack> | undefined;
export async function registerCharacterPacks(app: FastifyInstance, db: Db) {
  const official = await (officialPack ??= readOfficialPack());
  const packs = db.collection<{ _id: string; info: PackInfo; archive: Binary }>("characterPacks");
  const settings = db.collection<{ _id: string; sharing: boolean }>("platformSettings");
  const key = "characterPackSharing";
  app.get("/api/v1/character-packs", async (_req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const docs = await packs
      .find({ _id: { $ne: officialId } }, { projection: { info: 1 } })
      .sort({ _id: 1 })
      .toArray();
    return {
      data: {
        sharing: (await settings.findOne({ _id: key }))?.sharing === true,
        items: [official.info, ...docs.map((d) => packView(d.info))],
      },
    };
  });
  app.get<{ Params: { id: string } }>("/api/v1/character-packs/:id", async (req, reply) => {
    const { id } = req.params;
    if (!validId.test(id)) throw missing();
    const archive =
      id === officialId ? official.archive : (await packs.findOne({ _id: id }))?.archive;
    if (!archive) throw missing();
    return reply
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", `attachment; filename="${id}.zip"`)
      .type("application/zip")
      .send(Buffer.isBuffer(archive) ? archive : Buffer.from(archive.buffer));
  });
  // These routes run behind the same platform GM onRequest guard as all /admin operations.
  app.put("/api/v1/admin/character-packs/sharing", async (req) => {
    const data = sharingSchema.parse(req.body);
    await settings.updateOne({ _id: key }, { $set: data }, { upsert: true });
    return { data };
  });
  app.post(
    "/api/v1/admin/character-packs",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      if (!req.isMultipart()) throw bad();
      let bytes: Buffer | undefined;
      for await (const part of req.parts({
        limits: { fileSize: packLimit + 1, files: 1, fields: 0, parts: 2 },
      })) {
        if (part.type !== "file" || part.fieldname !== "file" || bytes) throw bad();
        bytes = await part.toBuffer();
        if (part.file.truncated) throw tooBig();
      }
      if (!bytes) throw bad();
      const { info, archive } = await inspectPack(bytes);
      if (info.id === officialId) throw reserved();
      try {
        await packs.insertOne({ _id: info.id, info, archive: new Binary(archive) });
      } catch (e) {
        if ((e as { code?: number }).code === 11000)
          throw new ApiError(409, "CHARPACK_EXISTS", "该 ID 已发布，需先下架旧包。");
        throw e;
      }
      return reply.code(201).send({ data: info });
    },
  );
  app.delete<{ Params: { id: string } }>("/api/v1/admin/character-packs/:id", async (req) => {
    if (req.params.id === officialId) throw reserved();
    if (
      !validId.test(req.params.id) ||
      !(await packs.deleteOne({ _id: req.params.id })).deletedCount
    )
      throw missing();
    return { data: { deleted: true } };
  });
}
