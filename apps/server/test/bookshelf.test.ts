import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import png from "pngjs";
import { catalog, inspectProject, usage } from "../src/platform/bookshelf.js";
const story = {
  id: "story",
  title: "潮汐",
  library: [],
  outline: "",
  appendix: "",
  chapters: [
    {
      id: "one",
      title: "港口",
      resources: [],
      blocks: [{ id: "start", kind: "公开描述", text: "雾起" }],
    },
  ],
};
test("书架只接收完整剧本，并按字节计算工程与封面用量", () => {
  const raw = JSON.stringify(story);
  assert.deepEqual(inspectProject(raw), { title: "潮汐", chapters: 1 });
  assert.equal(
    usage([{ bytes: Buffer.byteLength(raw) }, { bytes: 130 }]),
    Buffer.byteLength(raw) + 130,
  );
  for (const value of [
    { scenes: [] },
    { ...story, chapters: [] },
    { ...story, chapters: [...story.chapters, ...story.chapters] },
    { ...story, chapters: [{ ...story.chapters[0], resources: ["missing"] }] },
    {
      ...story,
      chapters: [
        {
          ...story.chapters[0],
          blocks: [{ id: "choice", kind: "分支选择", text: "走", target: "missing" }],
        },
      ],
    },
  ])
    assert.throws(() => inspectProject(JSON.stringify(value)));
});
test("商店跳过坏工程，保留无封面和封面损坏的作品", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agency-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const slug of ["valid", "absent", "corrupt", "broken"]) {
    const dir = join(root, "scenarios", slug);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "manifest.json"),
      JSON.stringify({ format: 1, author: "A", summary: "B", license: "CC0" }),
    );
    await writeFile(join(dir, "project.json"), slug === "broken" ? "{}" : JSON.stringify(story));
    if (slug === "valid")
      await writeFile(
        join(dir, "cover.png"),
        png.PNG.sync.write(new png.PNG({ width: 1, height: 1 })),
      );
    if (slug === "corrupt") await writeFile(join(dir, "cover.png"), "not a PNG");
  }
  const result = await catalog(root);
  assert.deepEqual(Object.fromEntries(result.items.map((r) => [r.slug, r.info.hasCover])), {
    valid: true,
    absent: false,
    corrupt: false,
  });
  assert.equal((await catalog("")).items.length, 0);
});
