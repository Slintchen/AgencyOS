import assert from "node:assert/strict";
import test from "node:test";
import { sheetTemplateOf } from "../src/sdk/sheets.js";

const read = (creation: unknown) =>
  sheetTemplateOf(
    {
      format: 1,
      kinds: [
        {
          id: "hero",
          label: "角色",
          seat: "none",
          creation,
          groups: [
            {
              id: "base",
              label: "概况",
              fields: [
                { id: "level", label: "等级", type: "integer", min: 1, max: 20 },
                { id: "note", label: "秘密", type: "text", see: "owner" },
                { id: "gift", label: "主持奖励", type: "boolean", edit: "host" },
                { id: "count", label: "推导", type: "integer", computed: true },
              ],
            },
          ],
        },
      ],
      compute: () => ({ count: 0 }),
    },
    false,
  ).kinds[0];

test("creation presets normalize labels, do not mutate defaults or expose private fields", () => {
  const preset = { label: "起步", values: { level: 3 } };
  const form = { fields: ["level"], presets: [preset] };
  const kind = read(form);
  preset.values.level = 5;
  assert.deepEqual(kind.creation?.presets, [{ label: { "zh-CN": "起步" }, values: { level: 3 } }]);
  assert.equal(kind.groups[0].fields[0].default, 1);
  assert.ok(!Object.hasOwn(read(undefined), "creation"));
  for (const id of ["note", "gift", "count", "missing", "level"])
    assert.throws(() => read({ ...form, fields: ["level", id] }), /creation/);
  for (const values of [{ level: 21 }, { level: "3" }, { level: 3, note: "private" }, {}])
    assert.throws(() => read({ ...form, presets: [{ label: "错", values }] }), /creation/);
  assert.throws(() => read({ ...form, presets: Array(33).fill(preset) }), /creation/);
});
