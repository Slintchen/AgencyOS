import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import {
  percentileResult,
  rollPercentile,
  derived,
  occupationBudget,
  randomSet,
  statKeys,
  baseSkill,
  statDescription,
  cocCatalog,
} from "../src/coc7/rules.js";
import { readInvestigator, validateWorkbookZip } from "../src/coc7/import.js";
import { applyValues, requireSheetValues, resolvePreview } from "../src/coc7/import-fill.js";
import { checkSkills } from "../src/coc7/import-check.js";

test("CoC7：检定边界、奖励骰的 00/0、惩罚骰、属性约定与衍生值", () => {
  assert.equal(percentileResult(1, 0).level, "critical");
  assert.equal(percentileResult(96, 49).level, "fumble");
  assert.equal(percentileResult(96, 50).level, "failure");
  assert.equal(percentileResult(100, 99).level, "fumble");
  assert.equal(percentileResult(10, 50).level, "extreme");
  assert.equal(percentileResult(25, 50).level, "hard");
  assert.equal(percentileResult(50, 50, "hard").success, false);
  let values = [0, 0, 5];
  assert.equal(rollPercentile(50, "regular", 1, () => values.shift()!).value, 50);
  values = [0, 0, 5];
  assert.equal(rollPercentile(50, "regular", -1, () => values.shift()!).value, 100);
  const stats = {
    STR: 60,
    CON: 55,
    SIZ: 65,
    DEX: 60,
    APP: 50,
    INT: 70,
    POW: 55,
    EDU: 60,
  };
  assert.equal(derived(stats, 45).hpMax, 12);
  assert.equal(derived(stats, 45).mpMax, 11);
  assert.equal(derived(stats, 45).damageBonus, "+1D4");
  assert.equal(derived(stats, 45).move, 6);
  assert.equal(occupationBudget("occ-2", stats), 240);
  assert.equal(baseSkill("left-37", stats, "步枪/霰弹枪"), 25);
  assert.equal(baseSkill("left-37", stats, "弓术"), 15);
  assert.equal(baseSkill("left-33", stats), 25);
  for (let i = 0; i < 100; i++)
    for (const n of Object.values(randomSet())) assert.ok(n >= 15 && n <= 90 && n % 5 === 0);
  const low = randomSet(() => 1),
    high = randomSet(() => 6);
  for (const k of ["STR", "CON", "DEX", "APP", "POW"]) assert.equal(low[k as keyof typeof low], 15);
  for (const k of ["SIZ", "INT", "EDU"]) assert.equal(low[k as keyof typeof low], 40);
  assert.ok(Object.values(high).every((n) => n === 90));
});
test("CoC7：属性描述按区间取表格原文，高于 90 为超越人类", () => {
  const cases: [keyof typeof cocCatalog.statNames, number, string][] = [
    ["STR", 7, "衰弱：没法站起来甚至端起一杯茶。"],
    ["STR", 8, "弱者，虚弱。"],
    ["STR", 32, "弱者，虚弱。"],
    ["STR", 33, "普通人水平。"],
    ["STR", 70, "普通人水平。"],
    ["STR", 71, "你见过的力气最大的人。"],
    ["STR", 90, "你见过的力气最大的人。"],
    ["STR", 91, "超越人类的力量"],
    ["APP", 110, "超越人类的外貌"],
    ["EDU", 95, "超越人类的教育"],
    ["SIZ", 40, "孩童，或身短体瘦（矮人）（15 kg）。"],
    ["SIZ", 50, "普通人类体型（中等身高和体重）（75 kg）。"],
    ["EDU", 65, "高中毕业。"],
    ["EDU", 66, "大学毕业。"],
    ["CON", 0, "死亡。"],
  ];
  for (const [k, v, text] of cases) assert.equal(statDescription(k, v), text, `${k} ${v}`);
  for (const k of statKeys) {
    const bands = cocCatalog.statDescriptions.bands[k];
    assert.equal(bands.at(-1)!.max, cocCatalog.statDescriptions.beyondHumanAbove);
    bands.forEach((b, i) => assert.ok(i === 0 || b.max > bands[i - 1].max));
  }
});
async function workbook(changes: Record<string, unknown> = {}) {
  const w = new ExcelJS.Workbook(),
    s = w.addWorksheet("人物卡");
  for (const [cell, value] of Object.entries({
    B3: "姓名",
    I3: "力量\nSTR",
    L3: "敏捷\nDEX",
    C3: "艾达·怀特",
    C5: "会计师",
    C6: 25,
    F6: "女",
    F4: "1920年代",
    C7: "阿卡姆",
    C8: "波士顿",
    J3: 50,
    J5: 60,
    J7: 60,
    M3: 50,
    M5: 50,
    M7: 70,
    P3: 60,
    P5: 70,
    M10: 45,
    D10: 12,
    Q10: 12,
    H10: 60,
    D15: "会计",
    F15: 5,
    H15: 45,
    J15: { formula: "SUM(F15:I15)", result: 50 },
    D25: "信用评级",
    F25: 0,
    H25: 40,
    J25: 40,
    H61: "一封旧信引我来到这里。",
    D61: "疲惫的旅人",
    G61: "√",
    B53: "祖传黄铜指虎",
    D53: "黄铜指虎",
    Y33: "位于城郊的小屋",
    B71: "手电筒",
    ...changes,
  }))
    s.getCell(cell).value = value as any;
  return Buffer.from(await w.xlsx.writeBuffer());
}
test("CoC7：读取指定表格布局与公式缓存，拒绝损坏/超大 ZIP", async () => {
  const buffer = await workbook(),
    p = await readInvestigator(buffer);
  assert.equal(p.profile.name, "艾达·怀特");
  assert.equal(p.stats.EDU, 70);
  assert.equal(p.profile.skills[0].occupation, 45);
  assert.equal(p.resources.hp, 12);
  assert.match(p.profile.backstory, /旧信/);
  assert.match(p.profile.possessions, /手电筒/);
  assert.equal(p.profile.backpack.items[0]?.name, "手电筒");
  assert.equal(p.profile.backpack.weapons[0]?.typeId, "unarmed");
  assert.equal(p.profile.backpack.weapons[1]?.name, "祖传黄铜指虎");
  assert.equal(p.profile.background.rows[0].value, "疲惫的旅人");
  assert.equal(p.profile.background.rows[0].marked, true);
  assert.equal(p.profile.background.story, "一封旧信引我来到这里。");
  assert.equal(p.profile.wealth.description, "位于城郊的小屋");
  assert.equal(p.template, "COC七版半自动人物卡 v1.9.5（移动端）");
  assert.match(p.profile.possessions, /祖传黄铜指虎 \/ 黄铜指虎/);
  assert.doesNotMatch(p.profile.possessions, /肉搏|请选择类型/);
  await assert.rejects(() => readInvestigator(Buffer.from("not a workbook")));
  const bomb = Buffer.from(buffer);
  const central = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bomb.writeUInt32LE(100 * 1024 * 1024, central + 24);
  assert.throws(() => validateWorkbookZip(bomb));
});
const cached = (result: string | number) => ({ formula: "1", result }) as any;
async function ruleBlankWorkbook(st: string, extra?: (w: ExcelJS.Workbook) => void) {
  const w = new ExcelJS.Workbook(),
    s = w.addWorksheet("人物卡");
  for (const range of ["E4:F4", "E7:F7", "D15:F15", "P15:Q15", "M61:N61", "M63:N63"])
    s.mergeCells(range);
  for (const [cell, value] of Object.entries({
    B3: "姓名",
    C3: "测试员",
    E4: "时代",
    G4: "1920s",
    B5: "职业",
    C5: "私家侦探",
    B6: "年龄",
    C6: 30,
    E6: "性别",
    F6: "女",
    B7: "住地",
    C7: "阿卡姆",
    E7: "故乡",
    G7: "波士顿",
    D15: "技能名称",
    G15: "初始",
    H15: "成长",
    I15: "职业",
    J15: "兴趣",
    K15: "成功率 普通/困难/极限",
    P15: "技能名称",
    R15: "初始",
    S15: "成长",
    T15: "职业",
    U15: "兴趣",
    V15: "成功率",
    D16: "会计",
    G16: 5,
    K16: cached(5),
    D17: "技艺①",
    E17: "摄影",
    G17: 5,
    J17: 10,
    K17: cached(15),
    D18: "取悦",
    G18: 15,
    J18: 25,
    K18: cached(40),
    D19: "格斗：",
    E19: "斗殴",
    G19: 25,
    J19: 20,
    K19: cached(45),
    D20: "外语①",
    E20: "拉丁语",
    G20: 1,
    J20: 20,
    K20: cached(21),
    D21: "信用评级",
    G21: 0,
    I21: 30,
    K21: cached(30),
    D22: "风水",
    G22: 15,
    K22: cached(15),
    D23: "武士道",
    G23: 10,
    J23: 10,
    K23: cached(20),
    D24: "克苏鲁神话",
    G24: 0,
    I24: "——",
    J24: "——",
    P16: "法律",
    R16: 5,
    T16: 45,
    V16: cached(50),
    P17: "博物学",
    R17: 10,
    T17: 20,
    V17: cached(30),
    B52: "武器名称",
    D52: "类型",
    B53: "无",
    D53: "肉搏",
    B54: "手杖",
    D54: "小型棍状物(警棍等)",
    B55: "神秘武器",
    D55: "未知类型",
    M61: "个人描述\n角色外貌",
    O61: "高个子",
    X61: "☑",
    M63: "思想与信念",
    O63: "相信科学",
    X63: "☐",
    D78: "物品名称",
    D79: "手电筒",
    D80: "笔记本",
    M79: "背景故事正文。",
  }))
    s.getCell(cell).value = value as any;
  w.addWorksheet("附表").getCell("B14").value = cached(st);
  w.addWorksheet("宠物").getCell("A1").value = cached(
    ".st宠物力量24宠物体质54宠物敏捷72宠物意志36宠物智力18宠物格斗50宠物闪避42",
  );
  w.addWorksheet("更新说明").getCell("A1").value = "2018.11.05更新 版本号：18.11.1";
  extra?.(w);
  return Buffer.from(await w.xlsx.writeBuffer());
}
const fullSt =
  ".st 测试员-力量60str60敏捷50dex50意志70pow70体质50con50外貌60app60教育80edu80体型60siz60智力70灵感70int70san70理智70幸运55运气55mp14魔法14hp11体力11会计5法律50摄影15取悦40魅惑40斗殴45拉丁语21信用30信誉30博物学30";
test("CoC7：按 .st 指令、技能表头与标签读取 18.11.1 系人物卡", async () => {
  const p = await readInvestigator(await ruleBlankWorkbook(fullSt));
  assert.equal(p.template, "COC七版规则空白卡 18.11.1");
  assert.equal(p.profile.name, "测试员");
  assert.equal(p.profile.age, 30);
  assert.equal(p.profile.gender, "女");
  assert.equal(p.profile.birthplace, "波士顿");
  assert.equal(p.profile.occupationId, "occ-91");
  assert.deepEqual(p.stats, {
    STR: 60,
    CON: 50,
    SIZ: 60,
    DEX: 50,
    APP: 60,
    INT: 70,
    POW: 70,
    EDU: 80,
  });
  assert.deepEqual(p.resources, { hp: 11, mp: 14, san: 70, luck: 55 });
  const skill = (id: string) => p.profile.skills.find((s) => s.id === id);
  assert.equal(skill("right-15")?.occupation, 45);
  assert.deepEqual([skill("left-19")?.specialty, skill("left-19")?.personal], ["摄影", 10]);
  assert.equal(skill("left-22")?.personal, 25); // 取悦 → 魅惑
  assert.deepEqual([skill("left-33")?.specialty, skill("left-33")?.personal], ["斗殴", 20]);
  assert.deepEqual([skill("left-43")?.specialty, skill("left-43")?.personal], ["拉丁语", 20]);
  assert.equal(skill("left-25")?.occupation, 30);
  assert.equal(skill("right-21")?.occupation, 20); // 博物学 → 自然学
  assert.ok(p.profile.skills.some((s) => s.name === "武士道" && s.personal === 10));
  assert.ok(!p.profile.skills.some((s) => s.name === "风水"));
  assert.deepEqual(p.profile.occupationSkills, ["right-15", "right-21"]);
  assert.deepEqual(
    p.profile.background.rows.slice(0, 2).map((r) => [r.value, r.marked]),
    [
      ["高个子", true],
      ["相信科学", false],
    ],
  );
  assert.equal(p.profile.background.story, "背景故事正文。");
  assert.deepEqual(
    p.profile.backpack.items.filter(Boolean).map((i) => i!.name),
    ["手电筒", "笔记本"],
  );
  assert.equal(p.profile.backpack.weapons[1]?.typeId, "weapon-10");
  assert.match(p.profile.possessions, /神秘武器 \/ 未知类型/);
  assert.ok(
    resolvePreview(p).skillChecks.some((c) => c.code === "custom" && /武士道/.test(c.message)),
  );
  assert.ok(p.warnings.some((w) => /未识别类型的武器.*神秘武器/.test(w)));
});
test("CoC7：职业按职业序号对应表格职业列表，职业栏填入职业名称", async () => {
  const withIndex = (index: number) =>
    ruleBlankWorkbook(fullSt, (w) => {
      const s = w.getWorksheet("人物卡")!;
      s.getCell("C5").value = "星空智慧圣女";
      s.mergeCells("E5:F5");
      s.getCell("E5").value = "职业序号";
      s.getCell("G5").value = index;
      const list = w.addWorksheet("职业列表");
      list.getCell("A1").value = "序号";
      list.getCell("B1").value = "职业";
      for (const [row, i, name] of [
        [2, 0, "选择职业序号为0，则清除职业模板提示和点数计算器。"],
        [3, 1, "自定义职业"],
        [162, 160, "神职人员(神官,巫女)"],
      ] as const) {
        list.getCell(row, 1).value = i;
        list.getCell(row, 2).value = name;
      }
    });
  const p = await readInvestigator(await withIndex(160));
  assert.equal(p.profile.occupationId, "occ-160");
  assert.deepEqual(
    p.missing.map((f) => f.field),
    [],
  );
  assert.ok(
    p.warnings.some((w) =>
      /按职业序号 160 以「神职人员\(神官,巫女\)」计算技能点，职业名称为“星空智慧圣女”。该职业出自《日本秘史》，表格注明使用前请征得 KP 同意/.test(
        w,
      ),
    ),
  );
  assert.equal(p.profile.occupationTitle, "星空智慧圣女");
  assert.doesNotMatch(p.profile.backstory, /星空智慧圣女/);
  // 序号 1 is 自定义职业: the title cannot be matched, so the player picks an occupation.
  const custom = await readInvestigator(await withIndex(1));
  assert.deepEqual(
    custom.missing.filter((f) => f.field === "occupationId").map((f) => f.sheetValue),
    ["星空智慧圣女"],
  );
  assert.equal(custom.profile.occupationTitle, "星空智慧圣女");
  // A 职业 cell that just repeats the template name leaves 职业名称 empty.
  assert.equal(
    (await readInvestigator(await ruleBlankWorkbook(fullSt))).profile.occupationTitle,
    "",
  );
});
test("CoC7：无技能表时按 .st 最终值导入，并拒绝空白与超限属性", async () => {
  const stOnly = async (st: string) => {
    const w = new ExcelJS.Workbook(),
      s = w.addWorksheet("人物卡");
    for (const [cell, value] of Object.entries({
      B3: "姓名",
      C3: "",
      B6: "年龄",
      C6: 41,
      B9: "指令",
      C9: cached(st),
    }))
      s.getCell(cell).value = value as any;
    return Buffer.from(await w.xlsx.writeBuffer());
  };
  const p = await readInvestigator(
    await stOnly(
      ".st 艾伦-力量60 敏捷50 意志70 体质50 外貌60 教育80 体型60 智力70 理智65 幸运55 侦查70 图书馆50 书法45 手枪40 驾驶30 闪避25",
    ),
  );
  assert.equal(p.template, "未登记模板（按 .st 指令、技能表头与标签读取）");
  assert.equal(p.profile.name, "艾伦");
  assert.deepEqual(
    p.missing.map((f) => [f.field, f.required]),
    [
      ["hp", false],
      ["mp", false],
      ["occupationId", true],
    ],
  );
  assert.deepEqual(resolvePreview(p).resources, { hp: 11, mp: 14, san: 65, luck: 55 });
  const skill = (id: string) => p.profile.skills.find((s) => s.id === id);
  assert.deepEqual([skill("right-34")?.base, skill("right-34")?.growth], [25, 45]);
  assert.equal(skill("right-16")?.growth, 30);
  assert.deepEqual([skill("left-19")?.specialty, skill("left-19")?.growth], ["书法", 40]);
  assert.deepEqual([skill("left-36")?.specialty, skill("left-36")?.growth], ["手枪", 20]);
  assert.equal(skill("left-29")?.growth, 10); // 驾驶 in .st means 汽车驾驶
  assert.equal(skill("left-28"), undefined); // 闪避 at DEX/2 needs no entry
  assert.ok(p.warnings.some((w) => /未找到技能表/.test(w)));
  const blank = await readInvestigator(
    await ruleBlankWorkbook(fullSt.replace(/力量60str60/, "力量0str0")),
  );
  assert.deepEqual(
    blank.missing.map((f) => f.field),
    ["STR"],
  );
  assert.throws(() => requireSheetValues(blank), /力量（STR）尚未填写/);
  const over = await readInvestigator(
    await ruleBlankWorkbook(fullSt.replace(/外貌60app60/, "外貌110app110")),
  );
  assert.equal(over.stats.APP, 110);
  assert.ok(resolvePreview(over).warnings.some((w) => /属性超过 99：外貌（APP） 110/.test(w)));
  const typo = await readInvestigator(
    await ruleBlankWorkbook(fullSt.replace(/外貌60app60/, "外貌1200app1200")),
  );
  assert.deepEqual(
    typo.missing.map((f) => [f.field, f.sheetValue]),
    [["APP", "1200"]],
  );
  assert.throws(() => requireSheetValues(typo), /外貌（APP）（表格为“1200”，须为 1–999）/);
  await assert.rejects(
    readInvestigator(
      await ruleBlankWorkbook(".st 力量60", (w) => w.removeWorksheet(w.getWorksheet("附表")!.id)),
    ),
    /没有找到已计算的 \.st 指令/,
  );
});
test("CoC7：表格缺少的数值列为补填项，只能补填缺失项，补填后重新核对", async () => {
  const read = await readInvestigator(
    await workbook({ M5: null, C5: "星空侦探", C6: 12, D10: null }),
  );
  assert.deepEqual(
    read.missing.map((f) => [f.field, f.required, f.sheetValue ?? ""]),
    [
      ["APP", true, ""],
      ["age", true, "12"],
      ["hp", false, ""],
      ["occupationId", true, "星空侦探"],
    ],
  );
  assert.equal(read.profile.occupationTitle, "星空侦探");
  assert.throws(
    () => requireSheetValues(read),
    /外貌（APP）尚未填写、年龄（表格为“12”，须为 15–89）/,
  );
  assert.throws(() => applyValues(read, { STR: 60 }), /力量（STR）已由表格提供/);
  assert.throws(() => applyValues(read, { APP: 0 }), /外貌（APP）须为 1–999 的整数/);
  assert.throws(() => applyValues(read, { occupationId: "occ-x" }), /请从平台职业表中选择职业/);
  let r = resolvePreview(read);
  assert.deepEqual(
    r.remaining.map((f) => f.field),
    ["APP", "age", "occupationId"],
  );
  assert.ok(r.skillChecks.some((c) => c.code === "occupation_pending"));
  const manual = applyValues(read, { APP: 55, age: 30, occupationId: "occ-2" });
  r = resolvePreview({ ...read, manual });
  assert.deepEqual(r.remaining, []);
  assert.equal(r.stats.APP, 55);
  assert.equal(r.profile.age, 30);
  assert.equal(r.resources.hp, 12); // left blank: (CON 60 + SIZ 60) / 10
  assert.deepEqual(
    r.skillChecks.map((c) => c.code),
    ["occupation_unspent", "personal_unspent"],
  );
  assert.match(r.skillChecks[0].message, /还有 195 点未分配（已用 85／280，「会计师」教育×4）/);
  // Legacy clients: unknown occupation keeps the placeholder and does not block.
  const legacy = requireSheetValues(await readInvestigator(await workbook({ C5: "星空侦探" })));
  assert.deepEqual(
    legacy.missing.map((f) => [f.field, f.required]),
    [["occupationId", false]],
  );
  assert.deepEqual(resolvePreview(legacy).remaining, []);
  assert.ok(legacy.warnings.some((w) => /未识别表格职业“星空侦探”/.test(w)));
});
test("CoC7：导入技能检查对照职业点、兴趣点、信用评级与本职技能", () => {
  const stats = { STR: 50, CON: 50, SIZ: 50, DEX: 51, APP: 50, INT: 60, POW: 50, EDU: 80 };
  const skill = (
    id: string,
    v: Partial<{
      occupation: number;
      personal: number;
      growth: number;
      base: number;
      specialty: string;
      name: string;
    }> = {},
  ) => ({
    id,
    specialty: "",
    occupation: 0,
    personal: 0,
    growth: 0,
    ...v,
  });
  const profile = (occupationId: string, skills: ReturnType<typeof skill>[]) =>
    ({ occupationId, skills, occupationSkills: [] }) as any;
  const codes = (p: any, mode: "table" | "st" = "table") =>
    checkSkills(p, stats, { mode, occupationKnown: true }).map((c) => c.code);
  // 医生（原作向）: science specialties may sit in either science slot; 拉丁语 matches 拉丁文.
  const doctor = profile("occ-44", [
    skill("left-39", { occupation: 40 }),
    skill("right-20", { occupation: 69 }),
    skill("left-43", { occupation: 30, specialty: "拉丁语" }),
    skill("right-30", { occupation: 20, specialty: "药学" }),
    skill("right-31", { occupation: 20, specialty: "生物学" }),
    skill("left-25", { occupation: 50 }),
    skill("left-17", { occupation: 91 }),
    skill("left-22", { personal: 60, base: 15 }),
    skill("right-16", { personal: 60, base: 20 }),
  ]);
  assert.deepEqual(codes(doctor), []);
  const archaeologist = profile("occ-11", [
    skill("left-18", { occupation: 90 }),
    skill("left-32", { occupation: 90 }),
    skill("right-23", { occupation: 90 }),
    skill("left-25", { occupation: 61, personal: 10 }),
    skill("left-26", { personal: 5 }),
    skill("right-34", { personal: 120, base: 25, growth: 7 }),
    skill("left-28", { base: 30 }),
    skill("custom-1", { name: "风水", personal: 10, base: 15 }),
  ]);
  const found = checkSkills(archaeologist, stats, { mode: "table", occupationKnown: true });
  assert.deepEqual(
    found.map((c) => c.code),
    [
      "mythos_points",
      "creation_cap",
      "credit_range",
      "occupation_skills",
      "occupation_over",
      "personal_over",
      "credit_personal",
      "custom",
      "base_differs",
      "growth",
    ],
  );
  assert.match(
    found.find((c) => c.code === "occupation_skills")!.message,
    /不在「考古学家（原作向）」的本职技能中：话术、神秘学/,
  );
  assert.match(
    found.find((c) => c.code === "credit_range")!.message,
    /信用评级为 71，不在「考古学家（原作向）」的 10–40/,
  );
  assert.match(found.find((c) => c.code === "base_differs")!.message, /闪避 表格 30／规则 25/);
  assert.deepEqual(found.find((c) => c.code === "occupation_skills")!.skillIds, [
    "left-32",
    "right-23",
  ]);
  assert.deepEqual(codes(profile("occ-2", [skill("left-28", { base: 25 })])), ["unallocated"]);
  assert.ok(codes(archaeologist, "st").includes("points_unknown"));
  assert.ok(!codes(archaeologist, "st").includes("occupation_over"));
});
test(
  "CoC7：多角色隔离、随机真实性、导入声明、购点报名限制及完整房间流程",
  { timeout: 120000 },
  async () => {
    const dbName = "triangle_coc7_test_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    });
    const req = (method: string, path: string, token?: string, payload?: any) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    const password = "Coc7-test-password!";
    try {
      const register = async (name: string) =>
        data(
          await req("POST", "/auth/register", undefined, {
            email: randomUUID() + "@coc.test",
            displayName: name,
            password,
          }),
          201,
        );
      const a = await register("调查员甲"),
        b = await register("调查员乙");
      for (const name of ["keeper", "otherkeeper"])
        await db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email: name + "@coc.test",
          displayName: name,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
          await req("POST", "/auth/login", undefined, {
            email: "keeper@coc.test",
            password,
          }),
        ),
        other = data(
          await req("POST", "/auth/login", undefined, {
            email: "otherkeeper@coc.test",
            password,
          }),
        );
      assert.equal((await req("GET", "/coc7/characters")).statusCode, 401);
      assert.equal((await req("GET", "/coc7/characters", a.token)).statusCode, 200);
      const oldCards = await db.collection("characters").countDocuments();
      const batch = data(await req("POST", "/coc7/generation-batches", a.token), 201);
      assert.equal(batch.sets.length, 5);
      assert.equal(Object.keys(batch.sets[0].stats).length, 8);
      const profile = { name: "远行者", age: 27, occupationId: "occ-2" };
      const random = data(
        await req("POST", "/coc7/characters", a.token, {
          batchId: batch.id,
          choice: 2,
          method: "random",
          stats: Object.fromEntries(statKeys.map((k) => [k, 90])),
          profile,
        }),
        201,
      );
      assert.deepEqual(random.stats, batch.sets[2].stats);
      assert.equal(random.provenance, "server_random");
      assert.equal(random.initialLuck, batch.luck);
      assert.ok(random.skills.every((s: any) => typeof s.specialty === "string"));
      assert.equal(
        data(
          await req("POST", "/coc7/characters", a.token, {
            batchId: batch.id,
            choice: 0,
            method: "random",
            profile,
          }),
        ).id,
        random.id,
      );
      const anotherBatch = data(await req("POST", "/coc7/generation-batches", a.token), 201);
      const manual = data(
        await req("POST", "/coc7/characters", a.token, {
          batchId: anotherBatch.id,
          method: "point_buy",
          stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
          profile: { ...profile, name: "购点者" },
        }),
        201,
      );
      assert.equal(manual.total, 400);
      assert.equal(data(await req("GET", "/coc7/characters", a.token)).length, 2);
      assert.equal(await db.collection("characters").countDocuments(), oldCards);
      assert.equal((await req("GET", "/coc7/characters/" + random.id, b.token)).statusCode, 404);
      assert.equal(data(await req("GET", "/coc7/characters", gm.token)).length, 2);
      const badProfile = { ...profile, skills: [{ id: "right-34", base: 90 }] };
      assert.equal(
        (
          await req("POST", "/coc7/characters", b.token, {
            batchId: anotherBatch.id,
            method: "random",
            profile,
          })
        ).statusCode,
        409,
      );
      const badBatch = data(await req("POST", "/coc7/generation-batches", b.token), 201);
      assert.equal(
        (
          await req("POST", "/coc7/characters", b.token, {
            batchId: badBatch.id,
            method: "random",
            profile: badProfile,
          })
        ).statusCode,
        400,
      );
      const scenarioInput = {
        title: "雨夜来信",
        summary: "一封信，一个失踪的人。",
        keeperNotes: "秘密不可公开",
        capacity: 1,
        pointBuy: false,
      };
      assert.equal((await req("POST", "/coc7/scenarios", a.token, scenarioInput)).statusCode, 403);
      const s = data(await req("POST", "/coc7/scenarios", gm.token, scenarioInput), 201);
      assert.equal(
        "keeperNotes" in data(await req("GET", "/coc7/scenarios/" + s.id, a.token)),
        false,
      );
      // Another platform GM who never played here observes with the keeper's view, but does
      // not keep the scenario (start is refused below).
      assert.equal(
        "keeperNotes" in data(await req("GET", "/coc7/scenarios/" + s.id, other.token)),
        true,
      );
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/join", a.token, {
            characterId: manual.id,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/join", b.token, {
            characterId: random.id,
          })
        ).statusCode,
        404,
      );
      data(
        await req("POST", "/coc7/scenarios/" + s.id + "/join", a.token, {
          characterId: random.id,
        }),
      );
      assert.equal(
        (await req("POST", "/coc7/scenarios/" + s.id + "/start", other.token)).statusCode,
        403,
      );
      assert.equal(
        (await req("GET", "/coc7/scenarios/" + s.id + "/room", a.token)).statusCode,
        409,
      );
      assert.equal(
        (await req("POST", "/coc7/scenarios/" + s.id + "/start", gm.token)).statusCode,
        409,
      );
      data(
        await req("POST", "/coc7/scenarios/" + s.id + "/reviews/" + a.user.id, gm.token, {
          characterId: random.id,
          cardVersion: random.version,
          decision: "approved",
        }),
      );
      data(await req("POST", "/coc7/scenarios/" + s.id + "/start", gm.token));
      assert.equal(
        (await req("GET", "/coc7/scenarios/" + s.id + "/room", b.token)).statusCode,
        403,
      );
      data(await req("GET", "/coc7/scenarios/" + s.id + "/room", a.token));
      assert.equal(
        (await req("POST", "/coc7/scenarios/" + s.id + "/leave", a.token)).statusCode,
        409,
      );
      data(
        await req("POST", "/coc7/scenarios/" + s.id + "/messages", a.token, {
          content: "我检查信上的印章。",
        }),
        201,
      );
      const roll = data(
        await req("POST", "/coc7/scenarios/" + s.id + "/rolls", a.token, {
          kind: "attribute",
          key: "INT",
          purpose: "分析印章",
          bonus: 1,
        }),
        201,
      );
      assert.equal(roll.roll.target, random.stats.INT);
      assert.equal(roll.roll.tens.length, 2);
      assert.equal(roll.roll.characterId, random.id);
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/rolls", a.token, {
            kind: "sanity",
            purpose: "目睹异象",
            bonus: 1,
          })
        ).statusCode,
        400,
      );
      const resources = data(
        await req("PATCH", "/coc7/characters/" + random.id + "/resources", gm.token, {
          ...random.resources,
          hp: 0,
          reason: "调查遭遇",
          version: random.version,
        }),
      );
      assert.equal(resources.resources.hp, 0);
      assert.equal(resources.resourceHistory[0].reason, "调查遭遇");
      assert.equal(resources.resourceHistory[0].before.hp, random.resources.hp);
      assert.equal(
        (
          await req("PATCH", "/coc7/characters/" + random.id + "/resources", a.token, {
            ...random.resources,
            reason: "作弊",
            version: resources.version,
          })
        ).statusCode,
        403,
      );
      assert.match(
        (await req("GET", "/coc7/scenarios/" + s.id + "/export", a.token)).body,
        /分析印章/,
      );
      data(await req("POST", "/coc7/scenarios/" + s.id + "/end", gm.token));
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/messages", a.token, {
            content: "结束后",
          })
        ).statusCode,
        409,
      );
      data(await req("GET", "/coc7/scenarios/" + s.id + "/messages", a.token));
      const limited = data(
        await req("POST", "/coc7/scenarios", gm.token, {
          ...scenarioInput,
          title: "购点规则",
          pointBuy: true,
          pointCap: 395,
        }),
        201,
      );
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + limited.id + "/join", a.token, {
            characterId: manual.id,
          })
        ).statusCode,
        409,
      );
      data(
        await req("PATCH", "/coc7/scenarios/" + limited.id, gm.token, {
          ...scenarioInput,
          title: "购点规则",
          pointBuy: true,
          pointCap: 400,
          version: limited.version,
        }),
      );
      data(
        await req("POST", "/coc7/scenarios/" + limited.id + "/join", a.token, {
          characterId: manual.id,
        }),
      );
      const boundary = "----Coc7TestBoundary";
      const buffer = await workbook();
      const multipart = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="investigator.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
        ),
        buffer,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const oversized = (name: string, size: number) =>
        Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
          ),
          Buffer.alloc(size + 1),
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]);
      // Too large: the route's own documented error, not the multipart plugin's generic one.
      const bigSheet = await app.inject({
        method: "POST",
        url: "/api/v1/coc7/imports",
        headers: {
          authorization: "Bearer " + a.token,
          "content-type": "multipart/form-data; boundary=" + boundary,
        },
        payload: oversized("investigator.xlsx", 4 * 1024 * 1024),
      });
      assert.equal(bigSheet.statusCode, 413, bigSheet.body);
      assert.equal(bigSheet.json().error.code, "COC_XLSX_TOO_LARGE");
      const preview = data(
        await app.inject({
          method: "POST",
          url: "/api/v1/coc7/imports",
          headers: {
            authorization: "Bearer " + a.token,
            "content-type": "multipart/form-data; boundary=" + boundary,
          },
          payload: multipart,
        }),
        201,
      );
      assert.equal(
        (
          await req("POST", "/coc7/imports/" + preview.id + "/confirm", a.token, {
            method: "random",
            name: "导入者",
            trustDeclaration: false,
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await req("POST", "/coc7/imports/" + preview.id + "/confirm", b.token, {
            method: "random",
            name: "窃取导入",
            trustDeclaration: true,
          })
        ).statusCode,
        409,
      );
      const imported = data(
        await req("POST", "/coc7/imports/" + preview.id + "/confirm", a.token, {
          method: "random",
          name: "导入者",
          trustDeclaration: true,
        }),
        201,
      );
      assert.equal(imported.provenance, "xlsx_self_declared");
      assert.equal(imported.skills.find((s: any) => s.id === "left-15").value, 50);
      assert.ok(imported.sourceHash);
      assert.deepEqual(imported.importAudit.filled, []);
      // A sheet with blanks: rejected for old clients, fillable for clients that opt in.
      const gapsFile = await workbook({ M5: null, C5: "星空侦探", M10: null });
      const upload = (query: string) =>
        app.inject({
          method: "POST",
          url: "/api/v1/coc7/imports" + query,
          headers: {
            authorization: "Bearer " + a.token,
            "content-type": "multipart/form-data; boundary=" + boundary,
          },
          payload: Buffer.concat([
            multipart.subarray(0, multipart.indexOf(buffer)),
            gapsFile,
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]),
        });
      const rejected = await upload("");
      assert.equal(rejected.statusCode, 400);
      assert.match(rejected.json().error.message, /外貌（APP）尚未填写、幸运尚未填写/);
      const gaps = data(await upload("?allowMissing=true"), 201);
      assert.deepEqual(
        gaps.missing.map((f: any) => [f.field, f.required, f.value]),
        [
          ["APP", true, null],
          ["luck", true, null],
          ["occupationId", true, null],
        ],
      );
      assert.ok(gaps.skillChecks.some((c: any) => c.code === "occupation_pending"));
      const confirmGaps = (body: object) =>
        req("POST", "/coc7/imports/" + gaps.id + "/confirm", a.token, {
          method: "point_buy",
          name: "补填者",
          trustDeclaration: true,
          ...body,
        });
      const blocked = await confirmGaps({});
      assert.equal(blocked.statusCode, 400);
      assert.equal(blocked.json().error.code, "COC_IMPORT_MISSING");
      assert.match(blocked.json().error.message, /外貌（APP）、幸运、职业/);
      const notMissing = await req("PATCH", "/coc7/imports/" + gaps.id, a.token, {
        values: { STR: 70 },
      });
      assert.equal(notMissing.statusCode, 400);
      assert.equal(notMissing.json().error.code, "COC_IMPORT_FIELD");
      const outOfRange = await req("PATCH", "/coc7/imports/" + gaps.id, a.token, {
        values: { luck: 0 },
      });
      assert.equal(outOfRange.statusCode, 400);
      assert.match(outOfRange.json().error.message, /幸运须为 1–99 的整数/);
      assert.equal(
        (await req("PATCH", "/coc7/imports/" + gaps.id, b.token, { values: { APP: 50 } }))
          .statusCode,
        409,
      );
      const filled = data(
        await req("PATCH", "/coc7/imports/" + gaps.id, a.token, {
          values: { APP: 65, occupationId: "occ-2" },
        }),
      );
      assert.equal(filled.stats.APP, 65);
      assert.equal(filled.profile.occupationId, "occ-2");
      assert.deepEqual(
        filled.missing.map((f: any) => f.value),
        [65, null, "occ-2"],
      );
      assert.ok(filled.skillChecks.some((c: any) => c.code === "occupation_unspent"));
      const gapCard = data(await confirmGaps({ values: { luck: 50 } }), 201);
      assert.equal(gapCard.stats.APP, 65);
      assert.equal(gapCard.initialLuck, 50);
      assert.equal(gapCard.profile.occupationId, "occ-2");
      // The typed occupation is shown; the chosen template only drives skill points.
      assert.equal(gapCard.profile.occupationTitle, "星空侦探");
      assert.equal(gapCard.occupationDisplay, "星空侦探");
      assert.equal(imported.occupationDisplay, "会计师");
      assert.deepEqual(
        gapCard.importAudit.filled.map((f: any) => [f.field, f.source, f.value]),
        [
          ["APP", "manual", "65"],
          ["luck", "manual", "50"],
          ["occupationId", "manual", "会计师"],
        ],
      );
      assert.ok(gapCard.importAudit.skillChecks.some((c: any) => c.code === "occupation_unspent"));
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqgAAAABJRU5ErkJggg==",
        "base64",
      );
      const payload = Buffer.concat([
        Buffer.from(
          "--" +
            boundary +
            '\r\nContent-Disposition: form-data; name="file"; filename="clue.png"\r\nContent-Type: image/png\r\n\r\n',
        ),
        png,
        Buffer.from("\r\n--" + boundary + "--\r\n"),
      ]);
      data(
        await req("POST", "/coc7/scenarios/" + limited.id + "/reviews/" + a.user.id, gm.token, {
          characterId: manual.id,
          cardVersion: manual.version,
          decision: "approved",
        }),
      );
      data(await req("POST", "/coc7/scenarios/" + limited.id + "/start", gm.token));
      const image = data(
        await app.inject({
          method: "POST",
          url: "/api/v1/coc7/scenarios/" + limited.id + "/images",
          headers: {
            authorization: "Bearer " + a.token,
            "content-type": "multipart/form-data; boundary=" + boundary,
          },
          payload,
        }),
        201,
      );
      const bigImage = await app.inject({
        method: "POST",
        url: "/api/v1/coc7/scenarios/" + limited.id + "/images",
        headers: {
          authorization: "Bearer " + a.token,
          "content-type": "multipart/form-data; boundary=" + boundary,
        },
        payload: oversized("big.png", 1024 * 1024),
      });
      assert.equal(bigImage.statusCode, 413);
      assert.equal(bigImage.json().error.code, "COC_IMAGE_TOO_LARGE");
      // A 200 response alone misses BSON Binary being converted to an empty Buffer.
      for (const token of [a.token, gm.token]) {
        const downloaded = await req("GET", image.imageUrl, token);
        assert.equal(downloaded.statusCode, 200);
        assert.equal(downloaded.headers["content-type"], "image/png");
        assert.match(downloaded.headers["cache-control"] as string, /no-store/);
        assert.equal(downloaded.headers.vary, "Authorization");
        assert.deepEqual(downloaded.rawPayload, png);
      }
      assert.equal((await req("GET", image.imageUrl, b.token)).statusCode, 403);
      // Another platform GM observes the scenario's records, images and later changes included.
      assert.equal((await req("GET", image.imageUrl, other.token)).statusCode, 200);
      const chat = "/coc7/scenarios/" + limited.id + "/messages";
      const secret = data(await req("POST", chat, gm.token, { content: "记错了" }), 201);
      data(
        await req("POST", `${chat}/${secret.id}/retract`, gm.token, { operationId: randomUUID() }),
      );
      for (const token of [other.token, a.token])
        assert.deepEqual(
          data(await req("POST", chat + "/updates", token, { ids: [secret.id] })).items.map(
            (m: any) => m.content,
          ),
          ["消息已撤回"],
        );
      for (const refusedRequest of [
        await req("POST", chat + "/updates", b.token, { ids: [secret.id] }),
        await req("POST", `${chat}/${secret.id}/retract`, other.token, {
          operationId: randomUUID(),
        }),
      ])
        assert.equal(refusedRequest.statusCode, 403);
      const before = await req(
        "GET",
        "/coc7/scenarios/" + limited.id + "/messages?before=" + image.id,
        a.token,
      );
      assert.ok(data(before).items.every((m: any) => m.id !== image.id));
      const roster = data(await req("GET", "/coc7/scenarios/" + limited.id + "/room", a.token));
      assert.equal(roster.characters.length, 1);
      assert.equal(roster.characters[0].id, manual.id);
      const capacity = data(
        await req("POST", "/coc7/scenarios", gm.token, {
          ...scenarioInput,
          title: "容量竞争",
        }),
        201,
      );
      const bcard = data(
        await req("POST", "/coc7/characters", b.token, {
          batchId: badBatch.id,
          method: "random",
          profile,
        }),
        201,
      );
      const joins = await Promise.all([
        req("POST", "/coc7/scenarios/" + capacity.id + "/join", a.token, {
          characterId: random.id,
        }),
        req("POST", "/coc7/scenarios/" + capacity.id + "/join", b.token, {
          characterId: bcard.id,
        }),
      ]);
      assert.deepEqual(joins.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal(data(await req("GET", "/characters/me", a.token)).ownerId, a.user.id);
    } finally {
      assert.ok(db.databaseName.startsWith("triangle_coc7_test_"));
      await db.dropDatabase();
      await app.close();
    }
  },
);
