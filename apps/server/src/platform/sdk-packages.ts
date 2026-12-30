import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { Db } from "mongodb";
import type { AnyModule, InstalledModule, ModuleRegistry } from "../sdk/index.js";
import { platformRoutePrefixes } from "../sdk/registry.js";
import { ApiError } from "./errors.js";
import {
  digest,
  inspectArchive,
  packagesOf,
  type PackageDoc,
  type SdkArchive,
} from "./module-packages.js";
import { platformRoot } from "./modules.js";

type Replacement = { sha256: string; upgradeFrom?: string };

// Previews are not installed. Never persist or import them, even on a server restart.
// One short-lived slot per session, bounded across the API instance.
export function sdkPreviews() {
  const slots = new Map<
    string,
    { previewId: string; sha256: string; bytes: Buffer; expires: number; previous?: Replacement }
  >();
  function prune() {
    for (const [id, p] of slots) if (p.expires <= Date.now()) slots.delete(id);
  }
  return {
    stage(session: string, pack: SdkArchive, previous?: Replacement) {
      prune();
      slots.delete(session);
      if (slots.size >= 4)
        throw new ApiError(409, "PACKAGE_BUSY", "其他管理员正在确认模块，请稍后重试。");
      const previewId = randomUUID();
      const expires = Date.now() + 5 * 60_000;
      slots.set(session, {
        previewId,
        sha256: pack.sha256,
        bytes: pack.archive,
        expires,
        previous,
      });
      const timer = setTimeout(() => {
        if (slots.get(session)?.previewId === previewId) slots.delete(session);
      }, 5 * 60_000);
      timer.unref();
      return {
        ...pack.descriptor,
        ...(previous &&
          (previous.upgradeFrom ? { upgradeFrom: previous.upgradeFrom } : { addWeb: true })),
        previewId,
        sha256: pack.sha256,
        expiresAt: new Date(expires),
        fileCount: pack.files.size,
        requiresTrust: true,
      };
    },
    async take(session: string, previewId: string, sha256: string) {
      prune();
      const preview = slots.get(session);
      if (!preview || preview.previewId !== previewId || preview.sha256 !== sha256)
        throw new ApiError(
          409,
          "PACKAGE_PREVIEW_EXPIRED",
          "确认已过期或文件发生变化，请重新上传检查。",
        );
      slots.delete(session);
      const pack = await inspectArchive(preview.bytes);
      if (pack.kind !== "sdk" || pack.sha256 !== sha256)
        throw new ApiError(409, "PACKAGE_CHANGED", "模块包与确认信息不符，请重新上传。");
      return { pack, previous: preview.previous };
    },
    cancel(session: string, previewId: string) {
      if (slots.get(session)?.previewId === previewId) slots.delete(session);
    },
  };
}

// Both versions have passed the three-part manifest check. Compare numerically,
// including components longer than Number.MAX_SAFE_INTEGER.
function newer(version: string, previous: string) {
  const before = previous.split(".").map(BigInt);
  for (const [i, part] of version.split(".").map(BigInt).entries()) {
    if (part !== before[i]) return part > before[i]!;
  }
  return false;
}

export async function sdkReplacement(doc: PackageDoc, pack: SdkArchive): Promise<Replacement> {
  const conflict = () =>
    new ApiError(
      409,
      "PACKAGE_CONFLICT",
      "运行中的 SDK 包仅可同版补装网页，或升级到同名、同入口的更高版本；SDK 只允许同系列补丁升级，不能去掉已有网页。",
    );
  const sdk = doc.sdkPackage;
  if (sdk?.state !== "running") throw conflict();
  const bytes = Buffer.from(sdk.archive, "base64");
  if (digest(bytes) !== sdk.sha256) throw conflict();
  const old = await inspectArchive(bytes);
  if (
    old.kind !== "sdk" ||
    old.descriptor.id !== doc._id ||
    JSON.stringify(old.descriptor) !== doc.json ||
    JSON.stringify(sdk.descriptor) !== doc.json
  )
    throw conflict();
  const { web, ...base } = pack.descriptor;
  const current = old.descriptor;
  if (newer(base.version, current.version)) {
    // inspectArchive already checked both SDKs against the running host. A newer package
    // may need an additive patch (e.g. table music), never a different series or rollback.
    const series = (sdk: string) => sdk.slice(0, sdk.lastIndexOf("."));
    if (
      base.id !== current.id ||
      base.name !== current.name ||
      series(base.sdk) !== series(current.sdk) ||
      (base.sdk !== current.sdk && !newer(base.sdk, current.sdk)) ||
      base.entry !== current.entry ||
      (current.web && !web)
    )
      throw conflict();
    return { sha256: sdk.sha256, upgradeFrom: current.version };
  }
  // A same-version addition must preserve the exact server payload, including helpers.
  if (!web || current.web || JSON.stringify(base) !== doc.json) throw conflict();
  for (const name of new Set([...old.files.keys(), ...pack.files.keys()])) {
    if (name === "module.json" || /^README(?:\.zh-CN)?\.md$/.test(name)) continue;
    if (name.startsWith("web/") && !old.files.has(name)) continue;
    const before = old.files.get(name);
    if (!before || !pack.files.get(name)?.equals(before) || /^web\//i.test(name)) throw conflict();
  }
  return { sha256: sdk.sha256 };
}

export function checkSdkId(id: string, registry: ModuleRegistry) {
  if (
    ["ta", "coc7"].includes(id) ||
    platformRoutePrefixes.includes(`/${id}` as (typeof platformRoutePrefixes)[number]) ||
    registry.get(id) ||
    registry.forRoute(`/api/v1/${id}`) ||
    registry.refused.some((r) => (r.manifest as { id?: string } | undefined)?.id === id)
  )
    throw new ApiError(409, "PACKAGE_CONFLICT", "模块 ID 或路由已存在或被平台保留，不能覆盖安装。");
}

// A fresh, private directory avoids stale ESM imports on a reload. Files come only
// from the validated in-memory archive. No package manager or install scripts run.
export function sdkRuntime(db: Db) {
  const root = resolve(platformRoot, "var", "sdk-modules");
  const owned = new Set<string>();
  const collection = packagesOf(db);
  const loaded = new Map<string, { manifest: AnyModule; sha256: string }>();
  const web = new Map<string, { sha256: string; files: Map<string, Buffer> }>();
  async function materialize(pack: SdkArchive) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const dir = await mkdtemp(join(root, "run-"));
    owned.add(dir);
    for (const [name, file] of pack.files) {
      if (pack.descriptor.web && name.startsWith("web/")) continue;
      const target = resolve(dir, name);
      if (!target.startsWith(dir + sep)) throw new Error("Invalid module path");
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, file, { flag: "wx", mode: 0o600 });
    }
    return pathToFileURL(join(dir, pack.descriptor.entry)).href;
  }
  async function load(
    doc: PackageDoc,
    index: number,
    existing: ModuleRegistry,
  ): Promise<InstalledModule> {
    const sdk = doc.sdkPackage!;
    const refuse = (message: string): InstalledModule => ({
      index,
      manifest: {
        id: doc._id,
        name: sdk.descriptor.name,
        version: sdk.descriptor.version,
        sdk: sdk.descriptor.sdk,
      },
      refusal: { code: "MODULE_LOAD_FAILED", message },
    });
    if (sdk.state === "loading") {
      // Do not execute an interrupted first activation again. An active owner can
      // still report success; the admin page allows cleanup of stale loads only.
      return refuse("模块正在另一实例加载，或上次加载意外中断。");
    }
    if (sdk.state === "failed")
      return refuse(
        sdk.previous
          ? "升级失败，已停止自动重试。请在系统设置中恢复旧包。"
          : "上次加载失败，已停止自动重试。请在系统设置中移除后重新安装。",
      );
    try {
      checkSdkId(doc._id, existing);
      const archive = Buffer.from(sdk.archive, "base64");
      if (digest(archive) !== sdk.sha256) throw new Error("Package digest mismatch");
      const pack = await inspectArchive(archive);
      if (
        pack.kind !== "sdk" ||
        pack.descriptor.id !== doc._id ||
        JSON.stringify(pack.descriptor) !== doc.json
      )
        throw new Error("Package manifest changed");
      const entry = await materialize(pack);
      // Only the first activation needs a crash marker. On restart a failed first boot
      // cannot execute the same package repeatedly and keep the platform offline.
      if (sdk.state === "pending") {
        const claimed = await collection.updateOne(
          { _id: doc._id, "sdkPackage.state": "pending", "sdkPackage.sha256": sdk.sha256 },
          { $set: { "sdkPackage.state": "loading", "sdkPackage.startedAt": new Date() } },
        );
        if (!claimed.matchedCount) return refuse("其他实例正在加载或已移除该模块。");
      }
      const exports = /\.(ts|mts)$/.test(entry)
        ? await (
            await import("tsx/esm/api")
          ).tsImport(entry, { parentURL: import.meta.url, tsconfig: false })
        : await import(entry);
      const m = exports.default ?? exports.module;
      if (
        !m ||
        !["id", "name", "version", "sdk"].every(
          (k) => m[k] === pack.descriptor[k as keyof typeof pack.descriptor],
        )
      )
        throw new Error("SDK export does not match");
      loaded.set(doc._id, { manifest: m, sha256: sdk.sha256 });
      if (pack.descriptor.web) {
        const files = new Map<string, Buffer>();
        for (const [name, data] of pack.files)
          if (name.startsWith("web/")) files.set(name.slice(4), data);
        web.set(doc._id, { sha256: sdk.sha256, files });
      }
      return { index, manifest: m };
    } catch {
      await collection.updateOne(
        { _id: doc._id, "sdkPackage.sha256": sdk.sha256 },
        { $set: { "sdkPackage.state": "failed" } },
      );
      return refuse("SDK 模块未加载。请核对入口、依赖、版本及导出的模块清单。");
    }
  }
  return {
    load,
    webFiles(id: string, registry: ModuleRegistry) {
      return registry.get(id) === loaded.get(id)?.manifest ? web.get(id) : undefined;
    },
    async finish(registry: ModuleRegistry, ready: (id: string) => boolean) {
      for (const [id, { manifest, sha256 }] of loaded) {
        const state = registry.get(id) === manifest && ready(id) ? "running" : "failed";
        await collection.updateOne(
          { _id: id, "sdkPackage.sha256": sha256 },
          {
            $set: { "sdkPackage.state": state },
            ...(state === "running" && { $unset: { "sdkPackage.previous": "" as const } }),
          },
        );
      }
    },
    async close() {
      for (const dir of owned) {
        if (dirname(resolve(dir)) !== root || !dir.startsWith(join(root, "run-")))
          throw new Error("Unexpected module directory");
        await rm(dir, { recursive: true, force: true });
        owned.delete(dir);
      }
    },
  };
}
