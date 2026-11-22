import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  collectFiles,
  fileHash,
  fontPaths,
  manifestFile,
  readJson,
  releasePaths,
} from "./manifest.mjs";

const args = process.argv.slice(2);
const reuseFonts = args.includes("--reuse-fonts");
const revision = args.find((arg) => arg !== "--reuse-fonts") ?? "HEAD";
if (args.filter((arg) => arg !== "--reuse-fonts").length > 1)
  throw new Error("Usage: npm run release:pack -- [revision] [--reuse-fonts]");

const commit = execFileSync(
  "git",
  ["rev-parse", "--verify", "--end-of-options", revision + "^{commit}"],
  {
    encoding: "utf8",
  },
).trim();
const output = path.resolve(".runtime/releases");
const archive = path.join(
  output,
  "triangle-agency-" + commit + (reuseFonts ? "-reuse-fonts" : "") + ".tar.gz",
);
fs.mkdirSync(output, { recursive: true });
if (fs.existsSync(archive)) throw new Error("Archive already exists: " + archive);
const work = fs.mkdtempSync(path.join(output, "pack-"));

try {
  const stage = path.join(work, "stage");
  const builtArchive = path.join(work, "release.tar.gz");
  fs.mkdirSync(stage);
  const gitEnv = { ...process.env, GIT_INDEX_FILE: path.join(work, "index") };
  execFileSync("git", ["read-tree", commit], { env: gitEnv });
  const tracked = execFileSync("git", ["ls-files", "-z", "--", ...releasePaths], { env: gitEnv });
  execFileSync(
    "git",
    [
      "-c",
      "core.autocrlf=false",
      "checkout-index",
      "-z",
      "--stdin",
      "--prefix=" + stage.replaceAll(path.sep, "/") + "/",
    ],
    { env: gitEnv, input: tracked },
  );
  if (!process.env.npm_execpath) throw new Error("Run the packer with npm run release:pack");
  for (const command of [
    ["ci", "--no-audit", "--no-fund"],
    ["run", "build"],
    ["run", "api:check"],
    ["run", "kb:validate"],
  ]) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...command], {
      cwd: stage,
      stdio: "inherit",
    });
  }
  // Build metadata is specific to the checkout and is unnecessary on the server.
  for (const file of collectFiles(stage).filter((file) => file.endsWith(".tsbuildinfo")))
    fs.unlinkSync(path.join(stage, file));
  const manifest = {
    version: 1,
    sourceCommit: commit,
    contractVersion: readJson(path.join(stage, "contracts/openapi-v1.json")).info.version,
    reuseFonts,
    files: Object.fromEntries(collectFiles(stage).map((p) => [p, fileHash(path.join(stage, p))])),
  };
  fs.writeFileSync(path.join(stage, manifestFile), JSON.stringify(manifest, null, 2) + "\n");
  const excludes = reuseFonts ? fontPaths.map((dir) => "--exclude=" + dir) : [];
  execFileSync(
    "tar",
    [
      "-czf",
      builtArchive,
      "--format",
      "pax",
      ...excludes,
      "-C",
      stage,
      ...releasePaths,
      manifestFile,
    ],
    {
      stdio: "inherit",
    },
  );
  fs.copyFileSync(builtArchive, archive, fs.constants.COPYFILE_EXCL);
  const result = { archive, commit, bytes: fs.statSync(archive).size, sha256: fileHash(archive) };
  fs.writeFileSync(archive + ".json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
