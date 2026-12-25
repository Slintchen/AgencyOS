import assert from "node:assert/strict";
import test from "node:test";
import { parseBook } from "../../../packages/studio-core/mapBook.js";
import { parseBook as parseLocal } from "../src/platform/tactical-map/events/validation/parse.ts";

function draft(step: object) {
  const condition = { op: "compare", variable: "", comparator: "eq", value: false };
  const event = { title: "", home: "", once: false, audience: { kind: "host" }, triggers: [] };
  return {
    utcOffsetMinutes: 480,
    variables: [],
    events: [
      { ...event, id: "watch", binding: { kind: "watch", condition }, steps: [] },
      {
        ...event,
        id: "inspect",
        binding: { kind: "interact", point: { x: -1, y: 0 }, range: 0 },
        positions: { "@root": { x: 12, y: 19 } },
        steps: [
          {
            id: "if",
            kind: "condition",
            branches: [{ id: "yes", condition, steps: [] }],
            else: { id: "no", steps: [{ id: "nested", ...step }] },
          },
        ],
      },
    ],
  };
}

test("local and portable books retain unfinished interactions, watches and nested steps", () => {
  const raw = draft({ kind: "presentation", text: "" });
  assert.equal(parseBook(raw, true), raw);
  assert.equal(parseLocal(raw), raw);
  const broken = draft({ kind: "presentation", text: "", unexpected: true });
  for (const parse of [parseLocal, parseBook, (value: unknown) => parseBook(value, true)])
    assert.throws(() => parse(broken), /未知字段 unexpected/);
});

test("portable books reject nested module payloads and fixed accounts without changing local drafts", () => {
  const cell = { op: "cell", scene: "", x: 0, y: 0 };
  for (const step of [
    { kind: "action", action: "", payload: {} },
    { kind: "action", action: "example", payload: { values: [1, null] } },
    { kind: "tactical_action", action: { op: "manage", id: "", controller: null } },
    { kind: "tactical_action", action: { op: "manage", id: "", controller: "account" } },
    { kind: "tactical_action", action: { ...cell, kind: "private" } },
    { kind: "tactical_action", action: { ...cell, kind: "hide", user: "account" } },
  ]) {
    const raw = draft(step);
    const before = structuredClone(raw);
    assert.throws(() => parseBook(raw, true), /else\.steps\[0\].*(模块|控制者|私有格)/);
    assert.equal(parseBook(raw, false), raw);
    assert.equal(parseLocal(raw), raw);
    assert.deepEqual(raw, before);
  }
});
