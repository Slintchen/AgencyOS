import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { ApiError } from "../domain.js";
import { cocCatalog, type Profile } from "./rules.js";
import { blankBackpack, blankBackground, blankWealth } from "./sheet.js";
import {
  backstoryLabels,
  cellValue,
  maxImportedStat,
  readGenericWorkbook,
} from "./import-sheet.js";
import { assemble, type RawSheet, type SheetRead } from "./import-fill.js";

const v195 = { id: "semi-auto-v1.9.5", name: "COC七版半自动人物卡 v1.9.5（移动端）" };
// Cells of the v1.9.5 sheet holding values that the player may need to fill in by hand.
const v195Cells: Record<keyof RawSheet["values"], [string, number, number]> = {
  STR: ["J3", 1, maxImportedStat],
  CON: ["J5", 1, maxImportedStat],
  SIZ: ["J7", 1, maxImportedStat],
  DEX: ["M3", 1, maxImportedStat],
  APP: ["M5", 1, maxImportedStat],
  INT: ["M7", 1, maxImportedStat],
  POW: ["P3", 1, maxImportedStat],
  EDU: ["P5", 1, maxImportedStat],
  age: ["C6", 15, 89],
  luck: ["M10", 1, 99],
  hp: ["D10", 0, 50],
  mp: ["Q10", 0, 50],
  san: ["H10", 0, 99],
};

// Check ZIP directory sizes before ExcelJS expands XML or embedded images.
// External-workbook link parts are inert XML (never opened or fetched); they are only reported.
export function validateWorkbookZip(buffer: Buffer) {
  let externalLinks = false;
  if (buffer.length > 4 * 1024 * 1024 || buffer.readUInt32LE(0) !== 0x04034b50)
    throw new ApiError(400, "COC_XLSX", "请上传 4 MB 以内的 .xlsx 人物卡。");
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--)
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new ApiError(400, "COC_XLSX", "表格文件不完整。");
  const count = buffer.readUInt16LE(end + 10);
  let p = buffer.readUInt32LE(end + 16),
    total = 0;
  if (count > 500) throw new ApiError(400, "COC_XLSX", "表格内容过多。");
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50)
      throw new ApiError(400, "COC_XLSX", "表格目录无效。");
    const size = buffer.readUInt32LE(p + 24),
      len = buffer.readUInt16LE(p + 28),
      extra = buffer.readUInt16LE(p + 30),
      comment = buffer.readUInt16LE(p + 32);
    const name = buffer.subarray(p + 46, p + 46 + len).toString("utf8");
    total += size;
    if (
      size > 12 * 1024 * 1024 ||
      total > 24 * 1024 * 1024 ||
      /vbaProject|\.\.\/|^\//i.test(name) ||
      buffer.readUInt16LE(p + 8) & 1
    )
      throw new ApiError(
        400,
        "COC_XLSX",
        "表格含不支持的宏、加密或超大内容。",
      );
    if (/^xl\/externalLinks\//i.test(name)) externalLinks = true;
    p += 46 + len + extra + comment;
  }
  return { externalLinks };
}
export async function readInvestigator(buffer: Buffer): Promise<SheetRead> {
  if (buffer.length < 22)
    throw new ApiError(400, "COC_XLSX", "表格文件不完整。");
  const { externalLinks } = validateWorkbookZip(buffer);
  const linkWarning = externalLinks
    ? ["表格含指向其他工作簿的外部链接；平台不会打开这些链接，只读取本表已保存的数值。"]
    : [];
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
  } catch {
    throw new ApiError(
      400,
      "COC_XLSX",
      "无法读取表格，请用 Excel 或 WPS 保存为 .xlsx 后重试。",
    );
  }
  const sourceHash = createHash("sha256").update(buffer).digest("hex");
  const sheet = workbook.getWorksheet("人物卡");
  const text = (address: string) =>
    sheet ? String(cellValue(sheet.getCell(address))) : "";
  // v1.9.5 keeps its exact cell map; every other layout goes through the generic reader.
  if (
    !sheet ||
    !text("I3").includes("STR") ||
    !text("L3").includes("DEX") ||
    text("B3") !== "姓名"
  ) {
    const { template, warnings, ...parsed } = readGenericWorkbook(workbook);
    return assemble({
      ...parsed,
      template: template.name,
      sourceHash,
      warnings: [...warnings, ...linkWarning],
    });
  }
  if (sheet.rowCount > 1500 || sheet.columnCount > 150)
    throw new ApiError(
      400,
      "COC_XLSX_TEMPLATE",
      "请使用支持列表中的人物卡模板；“人物卡”工作表超出读取范围。",
    );
  const read = (address: string): string | number => {
    let v: any = sheet.getCell(address).value;
    if (v && typeof v === "object")
      v =
        "formula" in v || "sharedFormula" in v
          ? v.result
          : v.richText
            ? v.richText.map((x: any) => x.text).join("")
            : (v.text ?? "");
    return typeof v === "number" ? v : typeof v === "string" ? v.trim() : "";
  };
  // Blank or out-of-range values become fields for the player to fill in.
  const values = {} as RawSheet["values"],
    invalid: RawSheet["invalid"] = {};
  for (const [key, [address, min, max]] of Object.entries(v195Cells) as [
    keyof RawSheet["values"],
    [string, number, number],
  ][]) {
    const v = read(address),
      n = Number(v);
    const resource = key === "hp" || key === "mp" || key === "san";
    if (v === "" || (n === 0 && !resource)) values[key] = null;
    else if (!Number.isInteger(n) || n < min || n > max) {
      values[key] = null;
      invalid[key] = String(v);
    } else values[key] = n;
  }
  const matchedOccupation = cocCatalog.occupations.find(
    (o) => o.name === read("C5"),
  );
  const occupation = matchedOccupation ?? cocCatalog.occupations[0];
  const skills: Profile["skills"] = [];
  for (let row = 15; row <= 48; row++)
    for (const side of ["left", "right"]) {
      const [nc, bc, sp, gc, oc, pc, tc] =
        side === "left"
          ? ["D", "F", "E", "G", "H", "I", "J"]
          : ["O", "Q", "P", "R", "S", "T", "U"];
      const id = `${side}-${row}`,
        def = cocCatalog.skills.find((s) => s.id === id),
        name = String(read(nc + row));
      if (!name || name === "可自设") continue;
      const safe = (c: string) => {
        const v = read(c + row);
        if (v === "" || /^[-—–]+$/.test(String(v))) return 0;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 999)
          throw new ApiError(
            400,
            "COC_XLSX_SKILL",
            `${nc + row} 的技能数值无效。`,
          );
        return n;
      };
      const base = safe(bc),
        growth = safe(gc),
        occ = safe(oc),
        personal = safe(pc),
        value = safe(tc);
      if (value !== base + growth + occ + personal)
        throw new ApiError(
          400,
          "COC_XLSX_CACHE",
          `${tc + row} 的成功率与分项不一致，请重新计算并保存表格。`,
        );
      skills.push({
        id: def ? id : `custom-${side}-${row}`,
        name: def?.name ?? name,
        specialty: def?.specialty ? String(read(sp + row)).slice(0, 60) : "",
        base,
        growth,
        occupation: occ,
        personal,
      });
    }
  const backstory =
    backstoryLabels
      .map((label, i) => `${label}：${read("D" + (61 + i))}`)
      .join("\n") +
    "\n" +
    read("H61");
  const items = Array.from({ length: 10 }, (_, i) =>
    String(read("B" + (71 + i))),
  ).filter(Boolean);
  // Row 52 is the fixed unarmed attack; rows 53–57 hold the player's weapons.
  const weapons = Array.from({ length: 5 }, (_, i) =>
    ["B", "D", "E", "I", "K", "N", "P"]
      .map((c) => String(read(c + (53 + i))))
      .filter((v) => v && !/^←?请选择类型$/.test(v))
      .join(" / "),
  ).filter(Boolean);
  const backpack = blankBackpack() as any;
  for (let i = 0; i < 10; i++) {
    const line = String(read("B" + (71 + i)));
    if (line)
      backpack.items[i] = { name: line.slice(0, 100), quantity: 1, icon: "📦" };
  }
  for (let i = 1; i < 6; i++) {
    const type = cocCatalog.weaponTypes.find(
      (t) => t.type === read("D" + (52 + i)),
    );
    if (type)
      backpack.weapons[i] = {
        typeId: type.id,
        name: String(read("B" + (52 + i))).slice(0, 100) || type.type,
      };
  }
  const background = blankBackground();
  background.rows = background.rows.map((r, i) => ({
    ...r,
    value: String(read("D" + (61 + i))).slice(0, 2000),
    marked: /[✓✔√☑★]/.test(String(read("G" + (61 + i)))),
  }));
  background.story = String(read("H61"))
    .replace(/^请在此编写背景故事。?$/, "")
    .slice(0, 12000);
  const wealth = blankWealth();
  wealth.description = String(read("Y33"))
    .replace(/^可在此描述资产。?$/, "")
    .slice(0, 4000);
  const crSheet = workbook.getWorksheet("信誉参照表");
  if (crSheet) {
    wealth.currency = String(crSheet.getCell("V21").text ?? "").replace(
      "在此输入单位",
      "",
    );
    wealth.customTiers = wealth.customTiers.map((_, i) => {
      const custom = (col: string) => {
        const v = crSheet.getCell(col + (6 + i)).value as any;
        const value = typeof v === "object" && v ? v.result : v;
        return value === null ||
          value === undefined ||
          /^例[:：]/.test(String(value))
          ? ""
          : String(value).slice(0, 80);
      };
      return { cash: custom("T"), assets: custom("U"), spending: custom("V") };
    });
  }
  return assemble({
    template: v195.name,
    sourceHash,
    profile: {
      name: String(read("C3")).slice(0, 60),
      gender: String(read("F6")).slice(0, 40),
      era: String(read("F4")).slice(0, 60) || "1920年代",
      residence: String(read("C7")).slice(0, 120),
      birthplace: String(read("C8")).slice(0, 120),
      occupationId: occupation.id,
      // An occupation typed over the drop-down is the investigator's own title.
      occupationTitle: matchedOccupation ? "" : String(read("C5")).slice(0, 60),
      occupationSkills: skills
        .filter((s) => s.occupation > 0 && s.id !== "left-25")
        .slice(0, 8)
        .map((s) => s.id),
      skills,
      backstory: backstory.slice(0, 12000),
      possessions: [...items, ...weapons].join("\n").slice(0, 6000),
      backpack,
      background,
      wealth,
    },
    values,
    invalid,
    occupation: { matched: !!matchedOccupation, sheetName: String(read("C5")) },
    skillNotes: [],
    skillMode: "table",
    warnings: [`已识别模板：${v195.name}。`, ...linkWarning],
  });
}
