import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const releasePaths = [
  ".env.example",
  "LICENSE",
  "SOFTWARE_LICENSE.md",
  "README.md",
  "README.zh-CN.md",
  "package.json",
  "package-lock.json",
  "compose.yaml",
  "apps/server",
  "apps/web",
  "contracts",
  "docs",
  "examples",
  "knowledge-base",
  "packages",
  "scripts",
  "sources",
];

export const manifestFile = "RELEASE-MANIFEST.json";
export const installPaths = [...releasePaths, "node_modules", manifestFile];
export const fontPaths = ["apps/web/public/fonts", "apps/web/dist/fonts"];
export const indexPath = "apps/web/dist/index.html";
export const webAsset = /^apps\/web\/dist\/assets\/[^/]+-[\w-]{8,}\.[\w]+$/;
export const releaseId = /^[0-9a-f]{40}$/;
export const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const fileHash = (file) => sha256(fs.readFileSync(file));

function filesIn(root, relative) {
  const target = path.join(root, relative);
  const info = fs.lstatSync(target);
  if (info.isFile()) return [relative];
  if (!info.isDirectory())
    throw new Error("Expected a regular release file or directory: " + relative);
  return fs.readdirSync(target).flatMap((name) => filesIn(root, relative + "/" + name));
}

export function collectFiles(root) {
  return releasePaths.flatMap((p) => filesIn(root, p)).sort();
}

export function verifyFiles(root, manifest, { beforeCopy = false, retainedAssets = {} } = {}) {
  const actualFiles = new Set(collectFiles(root));
  for (const file of Object.keys(manifest.files)) {
    const missingSharedFont =
      beforeCopy && manifest.reuseFonts && fontPaths.some((dir) => file.startsWith(dir + "/"));
    if (!actualFiles.delete(file)) {
      if (missingSharedFont) continue;
      throw new Error("Missing release file: " + file);
    }
    if (fileHash(path.join(root, file)) !== manifest.files[file])
      throw new Error("Release file hash differs: " + file);
  }
  for (const file of actualFiles) {
    if (!webAsset.test(file) || !Object.hasOwn(retainedAssets, file))
      throw new Error("Unlisted release file: " + file);
    if (fileHash(path.join(root, file)) !== retainedAssets[file])
      throw new Error("Retained Web asset hash differs: " + file);
  }
  for (const file of Object.keys(retainedAssets))
    if (!actualFiles.has(file)) throw new Error("Missing retained Web asset: " + file);
}
