// Run as the dedicated mirror account, never as the Web/API account or root.
// The repository supplies data only: no checkout, filters, hooks or submodules.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";
import { catalog } from "../../apps/server/dist/platform/bookshelf.js";

const [remote, gitDir, root] = process.argv.slice(2);
const commitId = /^[0-9a-f]{40}$/;
const MiB = 1024 * 1024;
const limits = { "manifest.json": 8192, "project.json": 100 * MiB, "cover.png": 2 * MiB };
function git(...args) {
  return execFileSync("git", ["--git-dir", gitDir, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    maxBuffer: 101 * MiB,
    timeout: 120_000,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

async function sync() {
  assert(remote && gitDir && root, "Usage: sync.mjs <remote> <bare repository> <catalog root>");
  process.umask(0o027);
  const current = join(root, "current");
  let previous;
  try {
    previous = fs.readlinkSync(current);
    assert.match(previous, commitId);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // Keep a real ref for negotiation and garbage collection, not only FETCH_HEAD.
  const ref = "refs/remotes/origin/main";
  git(
    "fetch",
    "--quiet",
    "--no-tags",
    "--no-recurse-submodules",
    remote,
    `+refs/heads/main:${ref}`,
  );
  const sha = git("rev-parse", "--verify", `${ref}^{commit}`).toString().trim();
  assert.match(sha, commitId);
  if (previous === sha && fs.existsSync(join(current, "scenarios"))) {
    console.log("Store unchanged:", sha);
    return;
  }
  const files = git("ls-tree", "-rlz", sha, "--", "scenarios")
    .toString()
    .split("\0")
    .filter(Boolean);
  const stage = join(root, ".staging");
  const link = join(root, ".next");
  // A single systemd unit serializes writers. Clear only its own interrupted stage.
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { mode: 0o750 });
  try {
    let total = 0;
    const slugs = new Set();
    for (const record of files) {
      const match =
        /^100644 blob ([0-9a-f]{40}) +(\d+)\tscenarios\/([a-z0-9-]{1,64})\/(manifest\.json|project\.json|cover\.png)$/.exec(
          record,
        );
      assert(match, "Unexpected file or mode in scenarios/");
      const [, oid, length, slug, name] = match;
      total += Number(length);
      assert(Number(length) <= limits[name] && total <= 1024 * MiB, "Store size limit exceeded");
      slugs.add(slug);
      const folder = join(stage, "scenarios", slug);
      fs.mkdirSync(folder, { recursive: true, mode: 0o750 });
      const bytes = git("cat-file", "blob", oid);
      assert.equal(bytes.length, Number(length));
      fs.writeFileSync(join(folder, name), bytes, { flag: "wx", mode: 0o640 });
    }
    assert(slugs.size, "Refusing to replace the catalog with an empty tree");
    const { items } = await catalog(stage);
    assert.equal(items.length, slugs.size, "Invalid submission; keeping the previous catalog");
    const destination = join(root, sha);
    if (!fs.existsSync(destination)) fs.renameSync(stage, destination);
    fs.rmSync(link, { force: true });
    fs.symlinkSync(sha, link, "dir");
    fs.renameSync(link, current);
    console.log("Published store:", sha, items.length, "scenarios");
    // Retain one previous generation for in-flight readers and rollback.
    for (const name of fs.readdirSync(root)) {
      if (commitId.test(name) && name !== sha && name !== previous)
        fs.rmSync(join(root, name), { recursive: true });
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

sync().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
