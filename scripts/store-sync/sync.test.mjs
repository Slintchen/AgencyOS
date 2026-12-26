import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import fs from "node:fs";

test(
  "refresh publishes complete snapshots only and never rewrites project bytes",
  { skip: process.platform === "win32" && !process.env.STORE_TEST_SYMLINKS },
  (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), "agency-store-test-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const repo = join(root, "repo"),
      mirror = join(root, "mirror"),
      target = join(root, "catalog");
    fs.mkdirSync(target);
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main", repo);
    git("init", "-q", "--bare", mirror);
    const commit = () => {
      git("-C", repo, "-c", "core.autocrlf=false", "add", ".");
      git(
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "commit",
        "-qm",
        "catalog",
      );
      return git("-C", repo, "rev-parse", "HEAD");
    };
    const script = resolve(process.env.STORE_TEST_SCRIPT || "scripts/store-sync/sync.mjs");
    const sync = (ok = true) => {
      const result = spawnSync(process.execPath, [script, repo, mirror, target], {
        encoding: "utf8",
      });
      assert.equal(result.status, ok ? 0 : 1, result.stderr);
      return fs.readlinkSync(join(target, "current"));
    };
    const source = resolve("examples/studio/fourth-bell.agency-studio.json");
    const story = fs.readFileSync(source);
    const book = join(repo, "scenarios", "one");
    fs.mkdirSync(book, { recursive: true });
    fs.writeFileSync(
      join(book, "manifest.json"),
      JSON.stringify({ format: 1, author: "A", license: "test", summary: "demo" }),
    );
    fs.writeFileSync(join(book, "project.json"), story);
    const first = commit();
    assert.equal(sync(), first);
    assert.equal(sync(), first);
    const second = join(repo, "scenarios", "two");
    fs.cpSync(book, second, { recursive: true });
    const next = commit();
    assert.equal(sync(), next);
    assert.deepEqual(
      fs.readFileSync(join(target, "current", "scenarios", "two", "project.json")),
      story,
    );
    fs.writeFileSync(join(second, "project.json"), "{}");
    commit();
    assert.equal(sync(false), next);
    fs.rmSync(second, { recursive: true });
    const removed = commit();
    assert.equal(sync(), removed);
    assert.equal(fs.existsSync(join(target, "current", "scenarios", "two")), false);
    assert.equal(fs.existsSync(join(target, first)), false);
  },
);
