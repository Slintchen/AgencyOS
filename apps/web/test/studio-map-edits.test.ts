import assert from "node:assert/strict";
import test from "node:test";
import {
  chapter,
  copyDraft,
  draft,
  parseDraft,
  playerChapters,
} from "../src/platform/studio-lab/local";
import {
  commitMapDraft,
  manuscriptWithMap,
  putResource,
  type MapEdit,
} from "../src/platform/studio-lab/mapEdits";
import { setResourceLink, setResourcePublic } from "../src/platform/studio-lab/resources";
import { emptyScene } from "../src/platform/tactical-map/model";
import { makeRoom, serializeProject } from "../src/platform/tactical-map/scenes";

function map(name: string) {
  return {
    format: "agencyos.map.v1" as const,
    ...serializeProject({ active: "room", rooms: [makeRoom(emptyScene(name, 5, 5), "room")] }),
    sheets: [],
    images: {},
  };
}
const edit: MapEdit = {
  item: { id: "gate", kind: "地图", name: "旧海关", detail: "铁门", requires: ["light"] },
  use: "reference",
  visible: true,
};

test("first source save creates one v3 candidate, preserving pending text and metadata without mutating v2", () => {
  const d = draft();
  d.chapters[0].blocks[0].text = "尚未自动保存";
  const before = structuredClone(d);
  const next = manuscriptWithMap(d, d.chapters[0], edit, map("暗门"));
  assert.deepEqual(d, before);
  assert.equal(d.formatVersion, 2);
  assert.equal(next.formatVersion, 3);
  assert.equal(next.chapters[0].blocks[0].text, "尚未自动保存");
  assert.deepEqual(next.chapters[0].resources, ["gate"]);
  assert.deepEqual(next.library[0].requires, ["light"]);
  const renamed = putResource(next, next.chapters[0], { ...next.library[0], name: "新名称" }, true);
  const reopened = parseDraft(JSON.stringify(renamed));
  assert.equal(reopened.library[0].mapSource?.scenes[0].scene.name, "暗门");
  assert.equal(reopened.library[0].mapUse, "reference");
  const player = playerChapters(reopened.chapters, reopened.library);
  assert.equal(player[0].resources?.[0].name, "新名称");
  assert.doesNotMatch(JSON.stringify(player), /暗门|mapSource|light/);
});

test("shared changes stay shared; forking replaces only this reference in place and revokes disclosure", () => {
  const d = draft();
  const shared = manuscriptWithMap(d, d.chapters[0], edit, map("暗门"));
  shared.library.push({ id: "key", kind: "线索", name: "钥匙", detail: "" });
  const last = {
    ...chapter("第三章"),
    resources: ["key", "gate"],
    publicResources: ["key", "gate"],
  };
  shared.chapters.push(chapter("第二章"), last);
  const changed = manuscriptWithMap(shared, last, edit, map("合上的门"));
  assert.equal(changed.library.length, 2);
  assert.deepEqual(
    changed.chapters.map((c) => c.resources),
    [["gate"], [], ["key", "gate"]],
  );
  const fork = { ...edit, item: { ...edit.item, id: "ruin" }, forkOf: "gate" };
  const split = manuscriptWithMap(changed, last, fork, map("废墟"));
  assert.deepEqual(
    split.chapters.map((c) => c.resources),
    [["gate"], [], ["key", "ruin"]],
  );
  assert.deepEqual(split.chapters[2].publicResources, ["key"]);
  assert.deepEqual(split.chapters[0].publicResources, ["gate"]);
  assert.equal(split.library[0].mapSource?.scenes[0].scene.name, "合上的门");
  const copy = copyDraft(split, "副本");
  copy.library[2].mapSource!.scenes[0].scene.name = "新废墟";
  assert.equal(split.library[2].mapSource!.scenes[0].scene.name, "废墟");
  assert.notEqual(copy.id, split.id);
  assert.throws(
    () => manuscriptWithMap(changed, changed.chapters[1], fork, map("未关联")),
    /未关联/,
  );
  assert.throws(() => manuscriptWithMap(split, split.chapters[0], fork, map("重复")), /无法替换/);
});

test("editing an unlinked map cannot link or disclose it; replacing a legacy map discards only its template", () => {
  const d = draft(true);
  const old = d.library.find((r) => r.setup)!;
  const legacy = structuredClone(old);
  const chapter = setResourceLink(d.chapters[0], old.id, false);
  const next = manuscriptWithMap(d, chapter, { ...edit, item: old }, map("新工程"));
  assert.deepEqual(old, legacy);
  assert.ok(!next.chapters[0].resources.includes(old.id));
  assert.ok(!next.chapters[0].publicResources?.includes(old.id));
  const item = next.library.find((r) => r.id === old.id)!;
  assert.ok(item.mapSource && !Object.hasOwn(item, "setup"));
  const linked = setResourceLink(next.chapters[0], old.id, true);
  assert.equal(setResourcePublic(linked, old.id, false), linked);
  assert.doesNotThrow(() => parseDraft(JSON.stringify(next)));
});

test("map commit waits for the previous autosave, then waits for its own transaction", async () => {
  const d = draft();
  const next = manuscriptWithMap(d, d.chapters[0], edit, map("暗门"));
  const saving = Promise.withResolvers<boolean>();
  const writing = Promise.withResolvers<number>();
  const started = Promise.withResolvers<void>();
  let time = 7,
    done = false,
    count = 0;
  const pending = commitMapDraft(
    next,
    saving.promise,
    () => ({ draft: d, time }),
    async (value, expected, resources) => {
      ++count;
      started.resolve();
      assert.equal(value, next);
      assert.equal(expected, 8);
      assert.equal(resources, true);
      return writing.promise;
    },
  ).then((result) => {
    done = true;
    return result;
  });
  assert.equal(count, 0);
  time = 8;
  saving.resolve(true);
  await started.promise;
  assert.equal(done, false);
  writing.resolve(9);
  assert.deepEqual(await pending, { draft: next, time: 9 });
  assert.equal(count, 1);
});

test("quota, concurrent update and changed project failures keep the original and allow retry", async () => {
  const d = draft();
  const saved = { draft: d, time: 42 };
  const next = manuscriptWithMap(d, d.chapters[0], edit, map("暗门"));
  await assert.rejects(
    commitMapDraft(
      next,
      null,
      () => saved,
      async () => {
        throw new DOMException("quota", "QuotaExceededError");
      },
    ),
    /空间不足/,
  );
  await assert.rejects(
    commitMapDraft(
      next,
      Promise.resolve(false),
      () => saved,
      async () => {
        throw Error("其他标签页已更新");
      },
    ),
    /其他标签页/,
  );
  await assert.rejects(
    commitMapDraft(
      next,
      null,
      () => ({ draft: draft(), time: 1 }),
      async () => assert.fail(),
    ),
    /已切换/,
  );
  assert.equal(saved.draft.formatVersion, 2);
  assert.deepEqual(saved.draft.library, []);
  const retry = await commitMapDraft(
    next,
    null,
    () => saved,
    async (_, time) => time + 1,
  );
  assert.equal(retry.time, 43);
  assert.equal(retry.draft.formatVersion, 3);
});
