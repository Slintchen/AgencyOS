import { fromBufferPromise } from "yauzl";
import { crc32 } from "node:zlib";
import { createHash } from "node:crypto";
import { tacticalPolicy } from "../sdk/tactical.js";
import { supported } from "../sdk/registry.js";
import { z } from "zod";
import type { FastifyRequest } from "fastify";
import type { Db } from "mongodb";
import type { AnyModule } from "../sdk/index.js";
import { moduleCardAppearance } from "../sdk/module-card.js";
import { sheetTemplateOf, type SheetDeclaration } from "../sdk/sheets.js";
import { ApiError } from "./errors.js";
import { webType } from "./sdk-web.js";

// This package format is data, not a Node entry point. It cannot add routes, run hooks,
// replace an existing module, or import files from the server.
const manifest = z
  .object({
    format: z.literal(1),
    id: z
      .string()
      .max(40)
      .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
    name: z.string().trim().min(1).max(80),
    version: z
      .string()
      .max(32)
      .regex(/^\d+\.\d+\.\d+$/),
    sdk: z
      .string()
      .max(32)
      .regex(/^\d+\.\d+\.\d+$/),
    card: moduleCardAppearance.strict().optional(),
    tables: z
      .object({
        generic: z
          .object({
            kind: z
              .string()
              .regex(/^[a-z][a-z0-9-]{0,31}$/)
              .optional(),
          })
          .strict(),
        openHosting: z.boolean().default(false),
        peerHosting: z.boolean().optional(),
        tactical: tacticalPolicy.optional(),
        features: z
          .object({
            chat: z.boolean().optional(),
            rulebooks: z.boolean().optional(),
            board: z.boolean().optional(),
            tacticalMap: z.boolean().optional(),
            sceneChat: z.boolean().optional(),
            music: z.boolean().optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    dice: z.object({ freeRolls: z.boolean() }).strict(),
    sheets: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
const sdkManifest = manifest
  .pick({ format: true, id: true, name: true, version: true, sdk: true })
  .extend({
    web: z.literal(true).optional(),
    entry: z
      .string()
      .max(200)
      .regex(/\.(mjs|js|cjs|ts|mts)$/),
  })
  .strict();
export type SdkDescriptor = z.infer<typeof sdkManifest>;
export type PackageDoc = {
  _id: string;
  json: string;
  installedBy: string;
  createdAt: Date;
  sdkPackage?: {
    sha256: string;
    descriptor: SdkDescriptor;
    archive: string;
    previous?: { sha256: string; version: string };
    startedAt?: Date;
    state: "pending" | "loading" | "failed" | "running";
  };
};
export const packagesOf = (db: Db) => db.collection<PackageDoc>("modulePackages");
// Two base64-encoded 8 MiB ZIPs cannot share MongoDB's 16 MiB document limit.
export const packageBackupsOf = (db: Db) =>
  db.collection<{ _id: string; archive: string; installedBy: string }>("modulePackageBackups");
const invalid = () =>
  new ApiError(
    400,
    "PACKAGE_INVALID",
    "请选择有效的 JSON 或 ZIP 模块包。完整 SDK 包必须在根目录的 module.json 中指定 entry。",
  );
export function packageModule(json: string): AnyModule {
  let source: unknown;
  try {
    source = JSON.parse(json);
  } catch {
    throw invalid();
  }
  const result = manifest.safeParse(source);
  if (!result.success)
    throw new ApiError(
      400,
      "PACKAGE_MANIFEST",
      `模块清单格式有误：${result.error.issues[0]?.path.join(".") || "根字段"}。请对照示例检查。`,
    );
  const { format: _format, sheets, ...data } = result.data;
  if (["ta", "coc7", "dice-chat"].includes(data.id) || data.id in Object.prototype)
    throw new ApiError(409, "PACKAGE_RESERVED", "不能用上传包替换内置模块或通用团。");
  if (sheets) {
    try {
      sheetTemplateOf(sheets, true);
    } catch {
      throw new ApiError(
        400,
        "PACKAGE_SHEETS",
        "角色卡声明无效。网页安装只支持无需执行代码的声明式卡面。",
      );
    }
  }
  return {
    ...data,
    ...(sheets && { sheets: sheets as SheetDeclaration }),
    routePrefixes: [`/${data.id}`],
    capabilities: [],
    async register() {
      return {};
    },
  };
}
export const uploadBytes = 8 * 1024 * 1024;
const manifestLimit = 256 * 1024;
const unpackLimit = 24 * 1024 * 1024;
const tooLarge = () =>
  new ApiError(
    413,
    "PACKAGE_SIZE",
    "模块包最大 8 MiB，解压后最大 24 MiB，清单最大 256 KiB，最多 256 项。",
  );
export const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export type SdkArchive = {
  kind: "sdk";
  descriptor: SdkDescriptor;
  files: Map<string, Buffer>;
  sha256: string;
  archive: Buffer;
};

// Read once, with limits on the directory, declared lengths and actual output. No files
// are written and no module/loader is imported at this stage.
export async function inspectArchive(
  bytes: Buffer,
): Promise<SdkArchive | { kind: "data"; json: string }> {
  if (bytes.length > uploadBytes) throw tooLarge();
  const files = new Map<string, Buffer>();
  const paths = new Set<string>();
  try {
    const zip = await fromBufferPromise(bytes, { strictFileNames: true, validateEntrySizes: true });
    try {
      if (zip.entryCount > 256) throw tooLarge();
      let total = 0;
      for await (const item of zip.eachEntry()) {
        const directory = item.fileName.endsWith("/");
        const path = directory ? item.fileName.slice(0, -1) : item.fileName;
        const segments = path.split("/");
        const mode = (item.externalFileAttributes >>> 16) & 0xf000;
        if (
          item.isEncrypted() ||
          (mode && mode !== (directory ? 0x4000 : 0x8000)) ||
          path.length > 200 ||
          segments.length > 12 ||
          segments.some(
            (s) =>
              !s ||
              s.startsWith(".") ||
              /[\\:\x00-\x1f<>"|?*]|[. ]$/u.test(s) ||
              /^(node_modules|con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s),
          ) ||
          paths.has(path.toLowerCase())
        )
          throw invalid();
        paths.add(path.toLowerCase());
        if (directory) {
          if (item.uncompressedSize) throw invalid();
          continue;
        }
        if (
          total + item.uncompressedSize > unpackLimit ||
          (path === "module.json" && item.uncompressedSize > manifestLimit)
        )
          throw tooLarge();
        const chunks: Buffer[] = [];
        const stream = await zip.openReadStreamPromise(item);
        for await (const chunk of stream) {
          total += chunk.length;
          if (total > unpackLimit) throw tooLarge();
          chunks.push(chunk);
        }
        const file = Buffer.concat(chunks);
        if (file.length !== item.uncompressedSize || crc32(file) !== item.crc32) throw invalid();
        files.set(path, file);
      }
    } finally {
      zip.close();
    }
    const raw = files.get("module.json");
    if (!raw) throw invalid();
    const json = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    const data = JSON.parse(json);
    if (files.size === 1 && !data?.entry) return { kind: "data", json };
    const parsed = sdkManifest.safeParse(data);
    if (!parsed.success || !files.has(parsed.data.entry)) throw invalid();
    const descriptor = parsed.data;
    if (descriptor.web) {
      if (!files.get("web/index.html")?.length || /^web\//i.test(descriptor.entry)) throw invalid();
      for (const name of files.keys()) {
        if (name.startsWith("web/") && !webType(name)) throw invalid();
      }
    }
    if (!supported(descriptor.sdk))
      throw new ApiError(409, "PACKAGE_SDK", "该模块要求的 SDK 版本与当前服务端不兼容。");
    if (descriptor.id in Object.prototype) throw invalid();
    return { kind: "sdk", descriptor, files, sha256: digest(bytes), archive: bytes };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalid();
  }
}
export async function readPackage(req: FastifyRequest) {
  if (!req.isMultipart()) throw invalid();
  let result: Awaited<ReturnType<typeof inspectArchive>> | undefined;
  for await (const part of req.parts({
    limits: { fileSize: uploadBytes + 1, files: 1, parts: 2, fields: 0 },
  })) {
    if (result || part.type !== "file" || part.fieldname !== "file") throw invalid();
    const bytes = await part.toBuffer();
    if (part.file.truncated || bytes.length > uploadBytes) throw tooLarge();
    if (/\.zip$/i.test(part.filename)) result = await inspectArchive(bytes);
    else if (/\.json$/i.test(part.filename)) {
      if (bytes.length > manifestLimit) throw tooLarge();
      try {
        result = { kind: "data", json: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      } catch {
        throw invalid();
      }
    } else throw invalid();
  }
  if (!result) throw invalid();
  return result;
}
