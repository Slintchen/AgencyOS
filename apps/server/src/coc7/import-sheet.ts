// Template-independent reading of CoC7 character workbooks.
//
// Chinese community sheets differ in layout, but they share three stable anchors:
//   1. a dice-bot `.st` command computed by formula (attributes, SAN, Luck, often HP/MP);
//   2. a skill table whose header row reads 技能名称 / 初始 / 成长 / 职业 / 兴趣 / 成功率;
//   3. text labels such as 姓名、年龄、职业 next to their values.
// Only cached formula results are read; nothing in the workbook is evaluated.
import type ExcelJS from "exceljs";
import { ApiError } from "../platform/errors.js";
import { baseSkill, cocCatalog, statKeys, type Profile, type Stats } from "./rules.js";
import { blankBackground, blankBackpack, blankWealth } from "./sheet.js";
import { skillCheck, type SkillCheck } from "./import-check.js";
import type { RawSheet } from "./import-fill.js";

type Sheet = ExcelJS.Worksheet;
type Cell = ExcelJS.Cell;
type Resources = { hp: number; mp: number; san: number; luck: number };

export const backstoryLabels = [
  "个人描述",
  "思想/信念",
  "重要之人",
  "意义非凡之地",
  "宝贵之物",
  "特点",
  "伤口/疤痕",
  "恐惧症/狂躁症",
];
export const statLabels: Record<keyof Stats, string> = {
  STR: "力量（STR）",
  CON: "体质（CON）",
  SIZ: "体型（SIZ）",
  DEX: "敏捷（DEX）",
  APP: "外貌（APP）",
  INT: "智力（INT）",
  POW: "意志（POW）",
  EDU: "教育（EDU）",
};
/** Attributes above 99 are imported for Keeper review; this only rejects obvious typos. */
export const maxImportedStat = 999;
/** Warning listing attributes above 99, which the Keeper review highlights in red. */
export function overLimitWarning(stats: Stats) {
  const over = statKeys.filter((k) => stats[k] > 99);
  return over.length
    ? [
        `属性超过 99：${over.map((k) => `${statLabels[k]} ${stats[k]}`).join("、")}。已按表格导入，守密人审卡时会以红色标出。`,
      ]
    : [];
}
const compact = (s: string) => s.replace(/[\s　]+/g, "");
const fail = (code: string, message: string): never => {
  throw new ApiError(400, code, message);
};

/** Cached value of a cell. Formula results are used as saved; errors read as empty. */
export function cellValue(cell: Cell): string | number {
  let v: any = cell.master.value;
  if (v && typeof v === "object") {
    if (v instanceof Date) return "";
    if ("formula" in v || "sharedFormula" in v || "result" in v) v = v.result;
    else if (Array.isArray(v.richText)) v = v.richText.map((r: any) => r.text).join("");
    else if ("text" in v) v = v.text;
  }
  if (typeof v === "number") return Number.isFinite(v) ? v : "";
  return typeof v === "string" ? v.trim() : "";
}
const cellText = (cell: Cell) => String(cellValue(cell));
/** Integer content of a cell, or null when blank / a dash placeholder. */
function cellInt(cell: Cell, what: string): number | null {
  const v = cellValue(cell);
  if (v === "" || /^[-—–]+$/.test(String(v))) return null;
  const n = Number(v);
  if (!Number.isInteger(n))
    fail("COC_XLSX_SKILL", `${cell.master.address} 的${what}不是整数：${v}。`);
  return n;
}
/** The first cell to the right of a label, skipping the label's own merged area. */
function rightOf(ws: Sheet, row: number, col: number): Cell | null {
  const label = ws.getCell(row, col).master.address;
  for (let c = col + 1; c <= col + 16; c++) {
    const m = ws.getCell(row, c).master;
    if (m.address !== label) return m;
  }
  return null;
}
/** Existing, non-merged-away cells inside a range, in row-major order. */
function cells(ws: Sheet, rows: [number, number], cols: [number, number]) {
  const out: Cell[] = [];
  ws.eachRow((row, r) => {
    if (r < rows[0] || r > rows[1]) return;
    row.eachCell((cell, c) => {
      if (c >= cols[0] && c <= cols[1] && cell.master.address === cell.address) out.push(cell);
    });
  });
  return out;
}

// ---------------------------------------------------------------- skills
type Def = (typeof cocCatalog.skills)[number] & {
  options?: { name: string; base: number }[];
  defaultSpecialty?: string;
};
const defs = cocCatalog.skills as Def[];
const families = {
  craft: { re: /^技艺/, ids: ["left-19", "left-20", "left-21"] },
  science: { re: /^科学/, ids: ["right-30", "right-31", "right-32"] },
  fighting: { re: /^格斗/, ids: ["left-33", "left-34", "left-35"] },
  firearms: { re: /^射击/, ids: ["left-36", "left-37", "left-38"] },
  language: { re: /^外语/, ids: ["left-43", "left-44", "left-45"] },
  survival: { re: /^生存/, ids: ["right-36"] },
  pilot: { re: /^驾驶$/, ids: ["right-26"] },
  lore: { re: /^(学问|学识)/, ids: ["right-44"] },
} as const;
type Family = keyof typeof families;
const familyIds = new Set<string>(Object.values(families).flatMap((f) => [...f.ids]));
// Spelling differences between templates, dice bots and the platform catalogue.
const aliases: Record<string, string> = {
  取悦: "魅惑",
  图书馆: "图书馆使用",
  计算机: "计算机使用",
  电脑: "计算机使用",
  信用: "信用评级",
  信誉: "信用评级",
  克苏鲁: "克苏鲁神话",
  cm: "克苏鲁神话",
  汽车: "汽车驾驶",
  开锁: "锁匠",
  撬锁: "锁匠",
  博物学: "自然学",
  领航: "导航",
  重型操作: "操作重型机械",
  重型机械: "操作重型机械",
  重型: "操作重型机械",
  骑术: "骑乘",
  侦察: "侦查",
  动物驯养: "驯兽",
  驯养动物: "驯兽",
};
// `.st` commands from the 18.11.1 family list 驾驶 as another name for 汽车驾驶.
const stAliases: Record<string, string> = { 驾驶: "汽车驾驶" };
const norm = (s: string) =>
  compact(s)
    .replace(/[：:①②③④⑤Ωω]/g, "")
    .toLowerCase();
type Resolved = { id: string } | { family: Family; specialty: string } | null;
function resolveSkill(name: string, specialty: string, mode: "table" | "st"): Resolved {
  const key = norm(name);
  if (mode === "table")
    for (const [f, spec] of Object.entries(families) as [Family, (typeof families)[Family]][])
      if (spec.re.test(key)) return { family: f, specialty };
  const target = norm((mode === "st" && stAliases[key]) || aliases[key] || key);
  const def = defs.find((d) => !familyIds.has(d.id) && norm(d.name) === target);
  if (def) return { id: def.id };
  if (mode === "st") {
    for (const f of ["craft", "science", "fighting", "firearms"] as const) {
      const option = defs
        .find((d) => d.id === families[f].ids[0])
        ?.options?.find((o) => o.name === name || o.name.split("/").includes(name));
      if (option) return { family: f, specialty: option.name };
    }
    if (/^.{1,8}语$/.test(name) && name !== "母语") return { family: "language", specialty: name };
    // A bare family name such as 生存 / 学问 carries no specialty.
    for (const [f, spec] of Object.entries(families) as [Family, (typeof families)[Family]][])
      if (f !== "pilot" && spec.re.test(key) && key.length <= 3)
        return { family: f, specialty: "" };
  }
  return null;
}
type Entry = {
  name: string;
  specialty: string;
  base: number;
  growth: number;
  occupation: number;
  personal: number;
};
/** Map table rows or `.st` values onto catalogue skills, family slots and custom skills. */
function toProfileSkills(entries: Entry[], stats: Stats, mode: "table" | "st") {
  const skills: Profile["skills"] = [],
    used = new Set<string>(),
    custom: string[] = [],
    duplicates: string[] = [];
  const freeSlot = (f: Family, specialty: string) => {
    const ids = families[f].ids,
      first = defs.find((d) => d.id === ids[0]);
    if (mode === "st" && ids.some((id) => skills.find((s) => s.id === id)?.specialty === specialty))
      return "duplicate";
    if (first?.defaultSpecialty && specialty === first.defaultSpecialty && !used.has(ids[0]))
      return ids[0];
    return (
      ids.find((id, i) => !used.has(id) && !(i === 0 && first?.defaultSpecialty)) ??
      ids.find((id) => !used.has(id))
    );
  };
  for (const e of entries) {
    const r = resolveSkill(e.name, e.specialty, mode),
      invested = e.growth + e.occupation + e.personal;
    let id: string | undefined,
      specialty = "";
    if (r && "id" in r) {
      if (used.has(r.id)) {
        if (mode === "table") duplicates.push(e.name);
        continue;
      }
      id = r.id;
    } else if (r) {
      if (!r.specialty && !invested) continue; // an unused specialty slot
      const slot = freeSlot(r.family, r.specialty);
      if (slot === "duplicate") continue;
      if (slot) {
        id = slot;
        specialty = r.specialty.slice(0, 60);
      }
    }
    let { base, growth } = e;
    if (mode === "st") {
      const value = e.base;
      base = id ? baseSkill(id, stats, specialty) : Math.min(value, 99);
      growth = Math.max(0, value - base);
      if (value < base) base = value;
      if (id && !growth && !specialty && base === baseSkill(id, stats)) continue;
    }
    if (!id) {
      if (mode === "table" && !invested) continue; // template extension at its base value
      id = `custom-${skills.length + 1}`;
      custom.push(e.specialty ? `${e.name}（${e.specialty}）` : e.name);
    }
    if (base > 99 || e.occupation > 99 || e.personal > 99 || growth > 999)
      fail("COC_XLSX_SKILL", `技能“${e.name}”的数值超出平台可记录范围。`);
    used.add(id);
    const def = defs.find((d) => d.id === id);
    skills.push({
      id,
      name:
        def?.name ??
        compact(e.name)
          .replace(/[：:]$/, "")
          .slice(0, 70),
      specialty: def ? specialty : e.specialty.slice(0, 60),
      base,
      growth,
      occupation: e.occupation,
      personal: e.personal,
    });
  }
  if (skills.length > 90) fail("COC_XLSX_SKILL", "表格中的技能超过 90 项，平台无法记录。");
  return { skills, custom, duplicates };
}

// ---------------------------------------------------------------- .st command
const statAliases: Record<string, keyof Stats> = {
  力量: "STR",
  str: "STR",
  敏捷: "DEX",
  dex: "DEX",
  意志: "POW",
  pow: "POW",
  体质: "CON",
  con: "CON",
  外貌: "APP",
  app: "APP",
  教育: "EDU",
  edu: "EDU",
  知识: "EDU",
  体型: "SIZ",
  siz: "SIZ",
  智力: "INT",
  灵感: "INT",
  int: "INT",
};
const resourceAliases: Record<string, keyof Resources> = {
  hp: "hp",
  体力: "hp",
  生命: "hp",
  生命值: "hp",
  耐久: "hp",
  mp: "mp",
  魔法: "mp",
  魔法值: "mp",
  魔力: "mp",
  san: "san",
  san值: "san",
  理智: "san",
  理智值: "san",
  幸运: "luck",
  运气: "luck",
  luck: "luck",
};
const metaKeys = new Set([
  "年龄",
  "age",
  "时代",
  "年代",
  "db",
  "伤害加值",
  "体格",
  "build",
  "护甲",
  "mov",
  "移动",
  "移动力",
  "现金",
  "存款",
  "资产",
]);
const statWord = Object.keys(statAliases).join("|");
export function parseSt(raw: string) {
  let body = raw.replace(/^\s*[.。]st\s*/i, "");
  let name = "";
  // Dice! / Oliva style `.st 角色名-力量60…` names the card.
  const prefix = body.match(
    new RegExp(`^(.{0,40}?)-(?=\\s*(?:${statWord})\\s*[:：=]?\\s*\\d)`, "i"),
  );
  if (prefix) {
    name = /^\d*$/.test(prefix[1].trim()) ? "" : prefix[1].trim();
    body = body.slice(prefix[0].length);
  }
  const age = raw.match(/年龄\s*[:：]?\s*(\d{1,3})/);
  // Some sheets append an identity summary (时代:… 职业:…) and `&DB=…` expressions.
  body = body
    .split(/(?:时代|年代|职业|姓名|性别|住地|出身|身体状态|精神状态)\s*[:：]/)[0]
    .replace(/&[^&\s]*/g, " ");
  const pairs: { key: string; value: number }[] = [];
  for (const m of body.matchAll(/([^\d\s:：=|,，;；&]+?)\s*[:：=]?\s*(\d{1,4})(?!\d)/gu))
    pairs.push({ key: m[1].trim(), value: Number(m[2]) });
  const stats: Partial<Stats> = {},
    resources: Partial<Resources> = {},
    skills: { key: string; value: number }[] = [];
  for (const p of pairs) {
    const k = p.key.toLowerCase(),
      stat = statAliases[k],
      res = resourceAliases[k];
    if (stat) stats[stat] ??= p.value;
    else if (res) resources[res] ??= p.value;
    else if (!metaKeys.has(k)) skills.push(p);
  }
  return {
    name,
    age: age ? Number(age[1]) : undefined,
    stats,
    resources,
    skills,
  };
}
type ParsedSt = ReturnType<typeof parseSt> & { where: string };
/** The richest `.st` command in the workbook that names most core attributes. */
export function findSt(wb: ExcelJS.Workbook): ParsedSt | null {
  let best: ParsedSt | null = null,
    bestScore = 0;
  const seen = new Set<string>();
  for (const ws of wb.worksheets)
    for (const cell of cells(ws, [1, 3000], [1, 200])) {
      const text = cellValue(cell);
      if (typeof text !== "string" || !/^\s*[.。]st/i.test(text) || seen.has(text)) continue;
      seen.add(text);
      const parsed = parseSt(text);
      const named = Object.keys(parsed.stats).length;
      const score = named * 1000 + parsed.skills.length;
      if (named >= 6 && score > bestScore) {
        best = { ...parsed, where: `${ws.name}!${cell.address}` };
        bestScore = score;
      }
    }
  return best;
}

// ---------------------------------------------------------------- skill table
type Row = Entry & { total: number | null; address: string };
export function readSkillTable(ws: Sheet): Row[] | null {
  const rows: Row[] = [];
  let found = false;
  for (const head of cells(ws, [1, 120], [1, 200])) {
    if (compact(cellText(head)) !== "技能名称") continue;
    const r = Number(head.row),
      nameCol = Number(head.col),
      cols: Record<string, number> = {};
    for (let c = nameCol + 1; c <= nameCol + 30; c++) {
      const m = ws.getCell(r, c).master;
      if (m.address === head.address) continue; // the header's own merged area
      const t = compact(cellText(m));
      if (t === "技能名称") break;
      for (const [k, re] of [
        ["base", /^初始/],
        ["growth", /^成长/],
        ["occupation", /^职业/],
        ["personal", /^兴趣/],
        ["total", /^成功率/],
      ] as const)
        if (re.test(t) && !(k in cols)) cols[k] = c;
    }
    if (Object.keys(cols).length < 5) continue;
    found = true;
    let blank = 0;
    for (let row = r + 1; row <= r + 80; row++) {
      const nameCell = ws.getCell(row, nameCol).master;
      if (Number(nameCell.col) < nameCol) break; // a wider section starts here
      const name = cellText(nameCell);
      if (!name) {
        if (++blank >= 3) break;
        continue;
      }
      blank = 0;
      if (/^(武器|资产|背景|技能名称)/.test(name)) break;
      let specialty = "";
      for (let c = nameCol + 1; c < cols.base; c++) {
        const m = ws.getCell(row, c).master;
        if (m.address === nameCell.address) continue;
        specialty = cellText(m);
        if (specialty) break;
      }
      const n = (k: string, what: string) => cellInt(ws.getCell(row, cols[k]), what);
      const base = n("base", "初始值") ?? 0,
        growth = n("growth", "成长值") ?? 0,
        occupation = n("occupation", "职业点") ?? 0,
        personal = n("personal", "兴趣点") ?? 0,
        total = n("total", "成功率");
      if (/^(可自设|自定义)/.test(name) && !specialty && total === null) continue;
      if (Math.min(base, growth, occupation, personal) < 0)
        fail("COC_XLSX_SKILL", `${nameCell.address} 的技能数值无效。`);
      rows.push({
        name,
        specialty,
        base,
        growth,
        occupation,
        personal,
        total,
        address: ws.getCell(row, cols.total).master.address,
      });
    }
  }
  return found ? rows : null;
}

// ---------------------------------------------------------------- labels
const identityLabels = {
  name: /^(姓名|名字|调查员姓名)$/,
  occupation: /^职业(名称)?$/,
  occupationIndex: /^(职业序号|序号)$/,
  age: /^年龄$/,
  gender: /^性别$/,
  residence: /^(住地|现居地|居住地|住址|所在地)$/,
  birthplace: /^(故乡|出生地|籍贯|家乡|国籍|出身)$/,
  era: /^(时代|年代)$/,
} as const;
const otherLabels = /^(玩家|现时间|属性)$/;
const isLabel = (t: string) =>
  otherLabels.test(t) || Object.values(identityLabels).some((re) => re.test(t));
function readIdentity(ws: Sheet) {
  const out: Partial<Record<keyof typeof identityLabels, string>> = {};
  for (const cell of cells(ws, [1, 12], [1, 80])) {
    const t = compact(cellText(cell)).replace(/[:：]$/, "");
    for (const [key, re] of Object.entries(identityLabels) as [
      keyof typeof identityLabels,
      RegExp,
    ][])
      if (!(key in out) && re.test(t)) {
        const v = rightOf(ws, Number(cell.row), Number(cell.col));
        const text = v ? cellText(v) : "";
        out[key] = isLabel(compact(text)) ? "" : text;
      }
  }
  return out;
}
const backgroundLabels: [string, RegExp][] = [
  ["description", /^(个人描述|形象描述|外貌描述)(角色外貌)?$/],
  ["belief", /^(思想[与和/／]?信念|理想信念|信念)$/],
  ["person", /^重要之人$/],
  ["place", /^(意义非凡之地|非凡之地)$/],
  ["treasure", /^宝贵之物$/],
  ["traits", /^(特质|特点|人物特质)$/],
  ["scars", /^伤口[和与/／]?疤痕$/],
  ["phobias", /^(恐惧症[和与/／]?(狂躁症|躁狂症)|精神创伤)$/],
];
const sectionHeading =
  /^(物品名称|调查员负重|贴身物品|背包|饰品|武器|资产|调查员经历|快速参考|技能名称|背景)/;
const placeholder =
  /^(请务必在此填写背景故事|请在此编写背景故事|此处介绍角色的属性|请在这里详述|可在此描述资产|←?请选择类型)/;
function readBackground(ws: Sheet, storyCell?: string) {
  const background = blankBackground(),
    seen = new Set<string>();
  for (const cell of cells(ws, [30, 260], [1, 80])) {
    const t = compact(cellText(cell));
    if (!t || t.length > 10) continue;
    const hit = backgroundLabels.find(([, re]) => re.test(t));
    if (!hit || seen.has(hit[0])) continue;
    seen.add(hit[0]);
    const row = background.rows.find((r) => r.key === hit[0])!;
    const value = rightOf(ws, Number(cell.row), Number(cell.col));
    const text = value ? cellText(value) : "";
    if (!text || placeholder.test(text) || /^[☐☑✓✔√★]$/.test(text)) continue;
    row.value = text.slice(0, 2000);
    for (let c = Number(value!.col) + 1; c <= Number(value!.col) + 40; c++) {
      const mark = cellText(ws.getCell(Number(cell.row), c));
      if (/^[☑✓✔√★]$/.test(mark)) {
        row.marked = true;
        break;
      }
      if (mark === "☐") break;
    }
  }
  if (storyCell) {
    const story = cellText(ws.getCell(storyCell));
    if (!placeholder.test(story)) background.story = story.slice(0, 12000);
  }
  return background;
}
/** Items under 物品名称 and weapons under 武器名称 / 类型. */
function readEquipment(ws: Sheet) {
  const items: string[] = [],
    weapons: { name: string; type: string }[] = [];
  for (const head of cells(ws, [30, 260], [1, 80])) {
    const t = compact(cellText(head)),
      r = Number(head.row),
      col = Number(head.col);
    if (t === "物品名称" && !items.length)
      for (let row = r + 1; row <= r + 16; row++) {
        const cell = ws.getCell(row, col).master;
        if (cell.address === head.address) continue; // a header spanning two rows
        const v = cellText(cell);
        if (Number(cell.col) < col || sectionHeading.test(compact(v))) break;
        if (v && !placeholder.test(v)) items.push(v.slice(0, 100));
      }
    if (t === "武器名称" && !weapons.length) {
      let typeCol = 0;
      for (let c = col + 1; c <= col + 20 && !typeCol; c++)
        if (compact(cellText(ws.getCell(r, c))) === "类型") typeCol = c;
      for (let row = r + 1; row <= r + 8; row++) {
        const nameCell = ws.getCell(row, col).master,
          typeCell = typeCol ? ws.getCell(row, typeCol).master : null;
        if (
          Number(nameCell.col) < col ||
          typeCell?.address === nameCell.address || // a heading spanning the table
          sectionHeading.test(compact(cellText(nameCell)))
        )
          break;
        const name = cellText(nameCell),
          type = typeCell ? cellText(typeCell) : "";
        if (!name || name === "无" || type === "肉搏") continue;
        weapons.push({ name: name.slice(0, 100), type: placeholder.test(type) ? "" : type });
      }
    }
  }
  return { items, weapons };
}

// ---------------------------------------------------------------- templates
export type TemplateInfo = { id: string; name: string; storyCell?: string };
function sheetHas(wb: ExcelJS.Workbook, sheet: string, re: RegExp, rows = 600) {
  const ws = wb.getWorksheet(sheet);
  if (!ws) return false;
  for (const cell of cells(ws, [1, rows], [1, 60])) if (re.test(cellText(cell))) return true;
  return false;
}
export function detectTemplate(wb: ExcelJS.Workbook): TemplateInfo {
  if (sheetHas(wb, "建卡", /CY23/))
    return { id: "cy23-plus", name: "COC七版规则空白卡 CY23 Plus Final", storyCell: "W77" };
  if (wb.getWorksheet("忠诚伙伴") || sheetHas(wb, "人物卡", /洛儿.*更新/, 260))
    return { id: "luo-v10", name: "洛版空白卡 v10（洛儿 2025/10/10 更新）", storyCell: "W89" };
  if (sheetHas(wb, "更新说明", /版本号[:：]\s*18\.11\.1/))
    return { id: "rule-blank-18.11.1", name: "COC七版规则空白卡 18.11.1", storyCell: "M79" };
  return { id: "generic", name: "未登记模板（按 .st 指令、技能表头与标签读取）" };
}

// ---------------------------------------------------------------- assembly
/**
 * The sheet's occupation. These templates select it by 职业序号 from their own 职业列表 and
 * let the player write any title in the 职业 cell (希尔蕾雅: 序号 160, title 星空智慧圣女), so
 * the index decides. The platform numbers occupations the same way (occ-N = 序号 N).
 */
function findOccupation(text: string, index: string, wb: ExcelJS.Workbook) {
  const key = (s: string) =>
    compact(s)
      .replace(/（/g, "(")
      .replace(/）/g, ")")
      .replace(/[，、]/g, ",");
  const bare = (s: string) => key(s).replace(/\(.*?\)/g, "");
  const byName = (name: string) => {
    if (!name) return undefined;
    const exact = cocCatalog.occupations.find((o) => key(o.name) === key(name));
    if (exact) return exact;
    const loose = cocCatalog.occupations.filter((o) => bare(o.name) === bare(name));
    // "考古学家" → 考古学家（原作向）; with several variants prefer the core occupation.
    return loose.length === 1 ? loose[0] : loose.find((o) => !("book" in o));
  };
  // Blank templates may show a usage hint instead of an occupation; that is not a name.
  // Names may hold commas inside brackets, as in 神职人员(神官,巫女).
  const hint = (s: string) => s.length > 20 || /[，。,]/.test(s.replace(/[（(].*?[）)]/g, ""));
  let listName = "";
  if (/^\d+$/.test(index) && Number(index) >= 2) {
    const list = wb.worksheets.find((w) => /^职业/.test(w.name));
    if (list)
      for (let r = 1; r <= Math.min(list.rowCount, 600); r++)
        if (cellText(list.getCell(r, 1)) === String(Number(index))) {
          listName = cellText(list.getCell(r, 2));
          break;
        }
    if (hint(listName)) listName = "";
  }
  const sameId = cocCatalog.occupations.find((o) => o.id === "occ-" + Number(index));
  const byIndex = listName
    ? sameId && bare(sameId.name) === bare(listName)
      ? sameId
      : byName(listName)
    : undefined;
  const title = hint(text) ? "" : text;
  const match = byIndex ?? byName(title);
  return {
    /** What the sheet calls the occupation, for messages. */
    name: title || listName,
    index,
    match,
    byIndex,
    /** The 职业 cell as the investigator's own occupation (职业名称), unless it is just the template name. */
    title: title && !(match && key(title) === key(match.name)) ? title.slice(0, 60) : "",
  };
}
export function readGenericWorkbook(wb: ExcelJS.Workbook) {
  const template = detectTemplate(wb);
  const sheet =
    wb.getWorksheet("人物卡") ?? wb.worksheets.find((w) => readIdentity(w).name !== undefined);
  if (!sheet || sheet.rowCount > 3000 || sheet.columnCount > 200)
    fail("COC_XLSX_TEMPLATE", "未找到“人物卡”工作表。请使用支持列表中的人物卡模板。");
  const st = findSt(wb);
  if (!st)
    fail(
      "COC_XLSX_TEMPLATE",
      "表格中没有找到已计算的 .st 指令，无法读取属性。请确认使用支持列表中的模板，并在 Excel/WPS 中填写属性后重新计算并保存。",
    );
  // Blank or unusable values are reported as missing so the player can fill them in.
  const values: RawSheet["values"] = {} as RawSheet["values"],
    invalid: RawSheet["invalid"] = {};
  const take = (key: keyof RawSheet["values"], v: number | undefined, min: number, max: number) => {
    if (v === undefined || v === 0)
      values[key] = key === "hp" || key === "mp" || key === "san" ? (v ?? null) : null;
    else if (v < min || v > max) {
      values[key] = null;
      invalid[key] = String(v);
    } else values[key] = v;
  };
  for (const k of statKeys) take(k, st!.stats[k], 1, maxImportedStat);
  const id = readIdentity(sheet!);
  const ageText = id.age || (st!.age !== undefined ? String(st!.age) : "");
  const age = Number(ageText);
  if (!ageText) values.age = null;
  else if (!Number.isInteger(age) || age < 15 || age > 89) {
    values.age = null;
    invalid.age = ageText;
  } else values.age = age;
  take("luck", st!.resources.luck, 1, 99);
  take("hp", st!.resources.hp, 0, 50);
  take("mp", st!.resources.mp, 0, 50);
  take("san", st!.resources.san, 0, 99);
  // Skill initial values that depend on a blank attribute are corrected once it is filled in.
  const stats = Object.fromEntries(statKeys.map((k) => [k, values[k] ?? 0])) as Stats;

  const warnings: string[] = [],
    skillNotes: SkillCheck[] = [];
  const table = readSkillTable(sheet!);
  let mapped: ReturnType<typeof toProfileSkills>;
  if (table?.length) {
    for (const r of table) {
      const sum = r.base + r.growth + r.occupation + r.personal;
      if (r.total === null ? sum > 0 : r.total !== sum)
        fail(
          "COC_XLSX_CACHE",
          `${r.address} 的成功率与分项不一致，请在 Excel/WPS 中重新计算并保存表格。`,
        );
    }
    mapped = toProfileSkills(table, stats, "table");
    const totals = new Map(
      mapped.skills.map((s) => [s.id, (s.base ?? 0) + s.growth + s.occupation + s.personal]),
    );
    const differ = st!.skills
      .map((p) => ({ p, r: resolveSkill(p.key, "", "st") }))
      .filter(({ p, r }) => r && "id" in r && totals.has(r.id) && totals.get(r.id) !== p.value)
      .map(
        ({ p, r }) => `${p.key}（.st ${p.value}／技能表 ${totals.get((r as { id: string }).id)}）`,
      );
    if (differ.length)
      skillNotes.push(
        skillCheck(
          "notice",
          "st_differs",
          `.st 指令与技能表不一致，已按技能表导入：${differ.slice(0, 4).join("、")}。`,
        ),
      );
  } else {
    mapped = toProfileSkills(
      st!.skills.map((p) => ({
        name: p.key,
        specialty: "",
        base: p.value,
        growth: 0,
        occupation: 0,
        personal: 0,
      })),
      stats,
      "st",
    );
    warnings.push("未找到技能表，技能按 .st 指令中的最终成功率导入，高于初始值的部分记为成长。");
  }
  if (mapped.duplicates.length)
    skillNotes.push(
      skillCheck(
        "notice",
        "duplicate",
        `技能表中重复的技能只导入了第一项：${mapped.duplicates.slice(0, 4).join("、")}。`,
      ),
    );

  const occ = findOccupation(id.occupation ?? "", id.occupationIndex ?? "", wb);
  const occupation = occ.match ?? cocCatalog.occupations[0];
  const background = readBackground(sheet!, template.storyCell);
  const equipment = readEquipment(sheet!);
  const backpack = blankBackpack() as any;
  equipment.items.slice(0, 10).forEach((name, i) => {
    backpack.items[i] = { name, quantity: 1, icon: "📦" };
  });
  const unknownWeapons: string[] = [];
  let slot = 1;
  for (const w of equipment.weapons) {
    const type = cocCatalog.weaponTypes.find((t) => t.type === w.type);
    if (type && slot < 6) backpack.weapons[slot++] = { typeId: type.id, name: w.name };
    else unknownWeapons.push(w.type ? `${w.name}（${w.type}）` : w.name);
  }
  if (unknownWeapons.length)
    warnings.push(`未识别类型的武器已保留在物品原文中：${unknownWeapons.slice(0, 4).join("、")}。`);
  if (occ.byIndex)
    warnings.push(
      `按职业序号 ${occ.index} 以「${occupation.name}」计算技能点` +
        (occ.title ? `，职业名称为“${occ.title}”` : "") +
        "。" +
        ("kpConsent" in occupation && occupation.kpConsent
          ? `该职业出自${occupation.book}，表格注明使用前请征得 KP 同意。`
          : ""),
    );
  const backstory =
    backstoryLabels.map((label, i) => `${label}：${background.rows[i].value}`).join("\n") +
    "\n" +
    background.story;
  const profile = {
    name: (id.name || st!.name).slice(0, 60),
    gender: (id.gender ?? "").slice(0, 40),
    era: (id.era ?? "").slice(0, 60) || "1920年代",
    residence: (id.residence ?? "").slice(0, 120),
    birthplace: (id.birthplace ?? "").slice(0, 120),
    occupationId: occupation.id,
    occupationTitle: occ.title,
    occupationSkills: mapped.skills
      .filter((s) => s.occupation > 0 && s.id !== "left-25")
      .slice(0, 8)
      .map((s) => s.id),
    skills: mapped.skills,
    backstory: backstory.slice(0, 12000),
    possessions: [
      ...equipment.items,
      ...equipment.weapons.map((w) => (w.type ? `${w.name} / ${w.type}` : w.name)),
    ]
      .join("\n")
      .slice(0, 6000),
    backpack,
    background,
    wealth: blankWealth(),
  };
  return {
    template,
    profile,
    values,
    invalid,
    occupation: { matched: !!occ.match, sheetName: occ.name },
    skillNotes,
    skillMode: table?.length ? ("table" as const) : ("st" as const),
    warnings: [
      `已识别模板：${template.name}。属性与幸运来自 ${st!.where} 的 .st 指令${table?.length ? "，技能分配来自技能表" : ""}。`,
      ...warnings,
    ],
  };
}
