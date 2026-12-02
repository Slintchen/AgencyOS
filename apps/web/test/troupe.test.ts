import test from "node:test";
import assert from "node:assert/strict";
import {
  insertVerticalSpace,
  normalizeLayout,
  placeWidgetAtCoord,
  resizeWidgetRect,
  resolveWidgetFramed,
} from "../src/platform/troupe/layout.ts";
import { previewRollExpression, type CustomWidget } from "../src/platform/troupe/types.ts";
import {
  applyD100BonusPenalty,
  buildAttrMap,
  clampDefaultDie,
  evalArithmetic,
  judgeCheck,
  normalizeDiceExpr,
  parseCheckExpression,
} from "../../../examples/modules/dice-chat/dice-commands.ts";

test("pure 2D coordinate layout: stacks multiple fields flush beside tall portrait without gaps", () => {
  const layout = normalizeLayout([
    { id: "h1", key: "heading_1", kind: "heading", label: "基础信息", span: 12, x: 1, y: 1, h: 3 },
    { id: "t1", key: "text_1", kind: "text", label: "姓名", span: 9, x: 1, y: 4, h: 5 },
    { id: "t2", key: "text_2", kind: "text", label: "职业", span: 9, x: 1, y: 9, h: 5 },
    { id: "t3", key: "text_3", kind: "text", label: "阵营", span: 9, x: 1, y: 14, h: 5 },
    { id: "p1", key: "portrait_1", kind: "portrait", label: "立绘", span: 3, x: 10, y: 4, h: 15 },
  ]);

  const byId = new Map(layout.map((w) => [w.id, w]));
  assert.equal(byId.get("t1")?.y, 4);
  assert.equal(byId.get("t2")?.y, 9);
  assert.equal(byId.get("t3")?.y, 14);
  assert.equal(byId.get("p1")?.x, 10);
  assert.equal(byId.get("p1")?.y, 4);
  assert.equal(byId.get("p1")?.h, 15);
});

test("pure 2D coordinate layout: preserves intentional blank space and pushes only colliding blocks", () => {
  let layout = normalizeLayout([
    { id: "a", key: "a", kind: "text", label: "A", span: 6, x: 1, y: 1, h: 5 },
    { id: "b", key: "b", kind: "text", label: "B", span: 6, x: 1, y: 10, h: 5 },
  ]);
  // Intentional gap y=6..9 must remain intact
  assert.equal(layout.find((w) => w.id === "b")?.y, 10);

  // Place block C at right side of A (x=7, y=1) — zero collision, B stays at y=10
  layout = placeWidgetAtCoord(
    layout,
    { id: "c", key: "c", kind: "text", label: "C", span: 6, h: 5 },
    7,
    1,
    false,
  );
  assert.equal(layout.find((w) => w.id === "c")?.x, 7);
  assert.equal(layout.find((w) => w.id === "c")?.y, 1);
  assert.equal(layout.find((w) => w.id === "b")?.y, 10);

  // Widening A to 12/12 pushes only colliding C downward
  const widened = resizeWidgetRect(layout, "a", 12, 5);
  assert.equal(widened.find((w) => w.id === "a")?.span, 12);
  assert.equal(widened.find((w) => w.id === "c")?.y, 6);

  // Insert vertical space below y=6 shifts B and C down by 4 units
  const spaced = insertVerticalSpace(widened, 6, 4);
  assert.equal(spaced.find((w) => w.id === "a")?.y, 1);
  assert.equal(spaced.find((w) => w.id === "c")?.y, 10);
});

test("resolveWidgetFramed respects template sheetStyle and per-widget framed overrides", () => {
  const text: CustomWidget = { id: "1", key: "k", kind: "text", label: "名", span: 6 };
  const divider: CustomWidget = { id: "2", key: "d", kind: "divider", label: "", span: 12 };
  const spacer: CustomWidget = { id: "3", key: "s", kind: "spacer", label: "", span: 12 };

  assert.equal(resolveWidgetFramed(text, "paper"), false);
  assert.equal(resolveWidgetFramed(text, "cards"), true);
  assert.equal(resolveWidgetFramed({ ...text, framed: true }, "paper"), true);
  assert.equal(resolveWidgetFramed({ ...text, framed: false }, "cards"), false);
  assert.equal(resolveWidgetFramed(divider, "cards"), false);
  assert.equal(resolveWidgetFramed({ ...spacer, framed: true }, "cards"), false);
});

test("previewRollExpression formats standard XdN and ra check expressions with table defaultDie", () => {
  assert.equal(previewRollExpression("1d20+{str}", { str: 5 }, 100), "1d20+5");
  assert.equal(previewRollExpression("ra {str}", { str: 65 }, 100), "D100 判定 65");
  assert.equal(previewRollExpression("rah {str}", { str: 14 }, 20), "D20 暗判定 14");
  assert.equal(
    previewRollExpression("rb {hp}", { hp: { current: 12, max: 15 } }, 100),
    "D100 奖判定 12",
  );
});

test("dice-commands: defaultDie clamping, attribute math, Dice! shorthand, and check tiers", () => {
  assert.equal(clampDefaultDie(0), 1);
  assert.equal(clampDefaultDie(1), 1);
  assert.equal(clampDefaultDie(1000), 1000);
  assert.equal(clampDefaultDie(5000), 1000);
  assert.equal(clampDefaultDie("bad"), 100);

  const attrs = buildAttrMap(
    [
      { id: "1", key: "str", kind: "number", label: "力量", defaultValue: 60 },
      {
        id: "2",
        key: "hp",
        kind: "resource",
        label: "生命值 HP",
        defaultValue: { current: 12, max: 15 },
      },
    ],
    { str: 65, hp: { current: 10, max: 15 } },
  );

  assert.equal(evalArithmetic("{str}+10", attrs), 75);
  assert.equal(evalArithmetic("力量/2", attrs), 32);
  assert.equal(evalArithmetic("hp*2", attrs), 20);

  // Dice! shorthand conversion & 1d1 folding
  assert.equal(normalizeDiceExpr("3d6k2", 100, attrs).expression, "3d6kh2");
  assert.equal(normalizeDiceExpr("d", 20, attrs).expression, "1d20");
  assert.equal(normalizeDiceExpr("1d1+4", 1, attrs).constantTotal, 5);

  // Check parsing
  const raSpec = parseCheckExpression("ra 困难力量 推门", attrs);
  assert.ok(raSpec);
  assert.equal(raSpec.target, 32);
  assert.equal(raSpec.label, "困难力量");
  assert.equal(raSpec.reason, "推门");

  const rahSpec = parseCheckExpression("rah b2 {str}", attrs);
  assert.ok(rahSpec);
  assert.equal(rahSpec.hidden, true);
  assert.deepEqual(rahSpec.bonusPenalty, { kind: "b", count: 2 });
  assert.equal(rahSpec.target, 65);

  // Check tiers
  assert.equal(judgeCheck(1, 65, 100).tier, "大成功");
  assert.equal(judgeCheck(10, 65, 100).tier, "极难成功");
  assert.equal(judgeCheck(30, 65, 100).tier, "困难成功");
  assert.equal(judgeCheck(65, 65, 100).tier, "成功");
  assert.equal(judgeCheck(80, 65, 100).tier, "失败");
  assert.equal(judgeCheck(100, 65, 100).tier, "大失败");
  assert.equal(judgeCheck(96, 40, 100).tier, "大失败");
  assert.equal(judgeCheck(1, 1, 1).tier, "成功");
  assert.equal(judgeCheck(1, 0, 1).tier, "失败");
  assert.equal(judgeCheck(20, 12, 20).tier, "大失败");

  // Bonus/penalty candidate bounds
  const bp = applyD100BonusPenalty(45, "b", 2);
  assert.equal(bp.candidates.length, 3);
  assert.equal(bp.finalRoll, Math.min(...bp.candidates));
});
