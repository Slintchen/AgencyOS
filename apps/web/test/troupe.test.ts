import test from "node:test";
import assert from "node:assert/strict";
import { unwrapApiBody } from "../src/api.ts";
import {
  insertVerticalSpace,
  normalizeLayout,
  placeWidgetAtCoord,
  resizeWidgetRect,
  resolveWidgetFramed,
} from "../src/platform/troupe/layout.ts";
import {
  countPortraitWidgets,
  CUSTOM_TROUPE_CAPABILITY,
  isCustomTroupeModule,
  isSafeSheetBackgroundImage,
  isTemplateAtLeastAsNew,
  MAX_PORTRAIT_WIDGETS,
  normalizeBackgroundMode,
  normalizeWidgetBgColor,
  normalizeWidgetOpacity,
  previewRollExpression,
  resolveSheetBackgroundStyle,
  resolveWidgetSurfaceStyle,
  shouldApplyPublishedTemplate,
  type CustomWidget,
  type TableSheetTemplate,
} from "../src/platform/troupe/types.ts";
import { resolveModuleEntry } from "../src/module-ui/registry.ts";
import {
  applyD100BonusPenalty,
  buildAttrMap,
  clampDefaultDie,
  evalArithmetic,
  judgeCheck,
  normalizeDiceExpr,
  parseCheckExpression,
} from "../../../examples/modules/dice-chat/index.ts";

test("unwrapApiBody preserves null and falsy data payloads", () => {
  assert.equal(unwrapApiBody({ data: null }), null);
  assert.equal(unwrapApiBody({ data: false }), false);
  assert.equal(unwrapApiBody({ data: 0 }), 0);
  assert.equal(unwrapApiBody({ data: "" }), "");
  assert.deepEqual(unwrapApiBody({ data: { id: "t1" } }), { id: "t1" });
  assert.deepEqual(unwrapApiBody({ ok: true }), { ok: true });
});

test("isCustomTroupeModule gates new UI on dedicated capability so legacy dice-chat 0.2.0 keeps generic flow", () => {
  assert.equal(isCustomTroupeModule(undefined), false);
  assert.equal(isCustomTroupeModule({ id: "dice-chat", capabilities: ["dice-chat"] }), false);
  assert.equal(
    isCustomTroupeModule({
      id: "dice-chat",
      capabilities: ["dice-chat", CUSTOM_TROUPE_CAPABILITY],
    }),
    true,
  );
  assert.equal(
    isCustomTroupeModule({ id: "other-mod", capabilities: [CUSTOM_TROUPE_CAPABILITY] }),
    false,
  );
});

test("isTemplateAtLeastAsNew prevents delayed save responses from reverting a newer published template", () => {
  const make = (overrides: Partial<TableSheetTemplate>): TableSheetTemplate => ({
    tableId: "table-1",
    sourceTemplateId: null,
    name: "样板",
    description: "",
    sheetStyle: "paper",
    widgets: [],
    version: 1,
    updatedBy: "gm-1",
    updatedAt: "2026-12-03T10:00:00.000Z",
    ...overrides,
  });

  const v1 = make({ name: "旧版 v1", version: 1, updatedAt: "2026-12-03T10:00:00.000Z" });
  const v2 = make({ name: "新版 v2", version: 2, updatedAt: "2026-12-03T10:00:05.000Z" });

  // Delayed v1 save response must NOT replace displayed v2 template
  assert.equal(isTemplateAtLeastAsNew(v1, v2), false);
  // Newer v2 save/read response replaces v1, and same version is accepted
  assert.equal(isTemplateAtLeastAsNew(v2, v1), true);
  assert.equal(isTemplateAtLeastAsNew(v2, v2), true);
  // Initial null -> non-null accepted; null must not clobber already-published template
  assert.equal(isTemplateAtLeastAsNew(v1, null), true);
  assert.equal(isTemplateAtLeastAsNew(null, null), true);
  assert.equal(isTemplateAtLeastAsNew(null, v1), false);
  // Different table always accepted
  assert.equal(isTemplateAtLeastAsNew(make({ tableId: "table-2", version: 1 }), v2), true);
  // Fallback to updatedAt when version is absent
  const oldNoVer = make({ version: undefined, updatedAt: "2026-12-03T10:00:00.000Z" });
  const newNoVer = make({ version: undefined, updatedAt: "2026-12-03T10:00:10.000Z" });
  assert.equal(isTemplateAtLeastAsNew(oldNoVer, newNoVer), false);
  assert.equal(isTemplateAtLeastAsNew(newNoVer, oldNoVer), true);

  // A save can supersede the request sequence while the pending read carries a newer revision.
  assert.equal(shouldApplyPublishedTemplate(v2, v1, false), true);
  assert.equal(shouldApplyPublishedTemplate(v1, v2, false), false);
  assert.equal(shouldApplyPublishedTemplate(v2, v2, false), false);
  assert.equal(shouldApplyPublishedTemplate(v2, v2, true), true);
  assert.equal(shouldApplyPublishedTemplate(newNoVer, oldNoVer, false), false);
  assert.equal(shouldApplyPublishedTemplate(newNoVer, oldNoVer, true), true);
});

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
  assert.equal(layout.find((w) => w.id === "b")?.y, 10);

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

  const widened = resizeWidgetRect(layout, "a", 12, 5);
  assert.equal(widened.find((w) => w.id === "a")?.span, 12);
  assert.equal(widened.find((w) => w.id === "c")?.y, 6);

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

test("dice-commands: defaultDie clamping, multi-digit dice preservation (1d100/2d12/1d1000), and check tiers", () => {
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

  // Critical regression: multi-digit dice starting with 1 (d10, d12, d100, d1000) MUST NOT fold to constants!
  const d100 = normalizeDiceExpr("1d100", 100, attrs);
  assert.equal(d100.expression, "1d100");
  assert.equal(d100.constantTotal, null);

  const d100Default = normalizeDiceExpr("d", 100, attrs);
  assert.equal(d100Default.expression, "1d100");
  assert.equal(d100Default.constantTotal, null);

  const d12 = normalizeDiceExpr("2d12", 100, attrs);
  assert.equal(d12.expression, "2d12");
  assert.equal(d12.constantTotal, null);

  const d10 = normalizeDiceExpr("1d10+2d12", 100, attrs);
  assert.equal(d10.expression, "1d10+2d12");
  assert.equal(d10.constantTotal, null);

  const d1000 = normalizeDiceExpr("1d1000", 1000, attrs);
  assert.equal(d1000.expression, "1d1000");
  assert.equal(d1000.constantTotal, null);

  const mixedD1 = normalizeDiceExpr("1d1+1d100", 100, attrs);
  assert.equal(mixedD1.expression, "1+1d100");
  assert.equal(mixedD1.constantTotal, null);

  // Pure 1-sided dice fold cleanly
  assert.equal(normalizeDiceExpr("1d1", 1, attrs).constantTotal, 1);
  assert.equal(normalizeDiceExpr("3d1+2", 1, attrs).constantTotal, 5);
  assert.equal(normalizeDiceExpr("3d6k2", 100, attrs).expression, "3d6kh2");
  assert.equal(normalizeDiceExpr("d", 20, attrs).expression, "1d20");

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

  const bp = applyD100BonusPenalty(45, "b", 2);
  assert.equal(bp.candidates.length, 3);
  assert.equal(bp.finalRoll, Math.min(...bp.candidates));
});

test("countPortraitWidgets enforces MAX_PORTRAIT_WIDGETS = 1 and custom troupe opens overview workbench", () => {
  assert.equal(MAX_PORTRAIT_WIDGETS, 1);
  assert.equal(countPortraitWidgets([]), 0);
  assert.equal(
    countPortraitWidgets([{ kind: "text" }, { kind: "portrait" }, { kind: "number" }]),
    1,
  );
  assert.equal(countPortraitWidgets([{ kind: "portrait" }, { kind: "portrait" }]), 2);

  const customMod = {
    id: "dice-chat",
    name: "通用团",
    version: "0.4.0",
    sdk: "0.2.6",
    bundled: false,
    state: "running" as const,
    reason: null,
    capabilities: ["dice-chat", CUSTOM_TROUPE_CAPABILITY],
    tables: {
      generic: true,
      kind: "session",
      chat: true,
      spectators: true,
      openHosting: { supported: true, enabled: true },
    },
    dice: { freeRolls: true },
    offline: false,
    entry: { api: "/dice-chat", web: null },
    sheets: null,
  };
  const entry = resolveModuleEntry(customMod, "player");
  assert.equal(entry?.kind, "generic-tables");
  assert.equal(entry?.to, "/workspace/modules/dice-chat/overview");
  if (entry?.kind === "generic-tables") {
    assert.equal(entry.sheetsTo, "/workspace/modules/dice-chat/bookshelf");
  }
});

test("resolveSheetBackgroundStyle supports cover, stretch, tile and rejects unsafe URLs", () => {
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=";
  assert.equal(isSafeSheetBackgroundImage(png), true);
  assert.equal(isSafeSheetBackgroundImage("https://example.com/bg.webp"), true);
  assert.equal(isSafeSheetBackgroundImage("javascript:alert(1)"), false);
  assert.equal(isSafeSheetBackgroundImage("data:image/svg+xml;base64,PHN2Zz4="), false);
  assert.equal(isSafeSheetBackgroundImage(""), false);
  assert.equal(normalizeBackgroundMode("stretch"), "stretch");
  assert.equal(normalizeBackgroundMode("tile"), "tile");
  assert.equal(normalizeBackgroundMode("unknown"), "cover");

  assert.deepEqual(resolveSheetBackgroundStyle(null, "cover"), {});
  assert.deepEqual(resolveSheetBackgroundStyle("javascript:alert(1)", "stretch"), {});

  assert.deepEqual(resolveSheetBackgroundStyle(png, "cover"), {
    backgroundImage: `url("${png}")`,
    backgroundSize: "cover",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  });
  assert.deepEqual(resolveSheetBackgroundStyle("https://example.com/bg.png", "stretch"), {
    backgroundImage: 'url("https://example.com/bg.png")',
    backgroundSize: "100% 100%",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  });
  assert.deepEqual(resolveSheetBackgroundStyle("https://example.com/tile.png", "tile"), {
    backgroundImage: 'url("https://example.com/tile.png")',
    backgroundSize: "auto",
    backgroundPosition: "top left",
    backgroundRepeat: "repeat",
  });
});

test("resolveWidgetSurfaceStyle computes uniform widget surface color, opacity, and contrast ink", () => {
  assert.equal(normalizeWidgetBgColor("#AABBCC"), "#aabbcc");
  assert.equal(normalizeWidgetBgColor("red"), null);
  assert.equal(normalizeWidgetOpacity(75), 75);
  assert.equal(normalizeWidgetOpacity(150), 100);
  assert.equal(normalizeWidgetOpacity(-20), 0);
  assert.equal(normalizeWidgetOpacity(undefined), 100);

  // Default state leaves styling untouched
  assert.deepEqual(resolveWidgetSurfaceStyle(null, 100), {
    customized: false,
    hasCustomInk: false,
    vars: {},
  });

  // Opacity-only follows current theme via color-mix without overriding ink
  const opacityOnly = resolveWidgetSurfaceStyle(null, 70);
  assert.equal(opacityOnly.customized, true);
  assert.equal(opacityOnly.hasCustomInk, false);
  assert.match(
    opacityOnly.vars["--px-w-card-bg"],
    /color-mix\(in srgb, var\(--p-surface\) 70%, transparent\)/,
  );
  assert.match(
    opacityOnly.vars["--px-w-surface"],
    /color-mix\(in srgb, var\(--p-surface-alt\) 70%, transparent\)/,
  );

  // Dark custom color switches widget ink to light
  const darkSurface = resolveWidgetSurfaceStyle("#161925", 80);
  assert.equal(darkSurface.customized, true);
  assert.equal(darkSurface.hasCustomInk, true);
  assert.equal(darkSurface.vars["--px-w-surface"], "rgba(22, 25, 37, 0.8)");
  assert.equal(darkSurface.vars["--px-w-ink"], "#f4f6fb");

  // Light custom color switches widget ink to dark
  const lightSurface = resolveWidgetSurfaceStyle("#FFFFFF", 60);
  assert.equal(lightSurface.customized, true);
  assert.equal(lightSurface.hasCustomInk, true);
  assert.equal(lightSurface.vars["--px-w-surface"], "rgba(255, 255, 255, 0.6)");
  assert.equal(lightSurface.vars["--px-w-ink"], "#191c26");
});
