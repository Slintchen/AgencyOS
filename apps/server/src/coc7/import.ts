import { z } from "zod";
import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { ApiError } from "../domain.js";
import {
  cocCatalog,
  profileSchema,
  type Stats,
  type Profile,
} from "./rules.js";
import { blankBackpack, blankBackground, blankWealth } from "./sheet.js";

// Check ZIP directory sizes before ExcelJS expands XML or embedded images.
export function validateWorkbookZip(buffer: Buffer) {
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
      /vbaProject|externalLinks|\.\.\//i.test(name) ||
      buffer.readUInt16LE(p + 8) & 1
    )
      throw new ApiError(
        400,
        "COC_XLSX",
        "表格含不支持的宏、外部链接或超大内容。",
      );
    p += 46 + len + extra + comment;
  }
}
export async function readInvestigator(buffer: Buffer) {
  if (buffer.length < 22)
    throw new ApiError(400, "COC_XLSX", "表格文件不完整。");
  validateWorkbookZip(buffer);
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
  const sheet = workbook.getWorksheet("人物卡");
  if (!sheet || sheet.rowCount > 1500 || sheet.columnCount > 150)
    throw new ApiError(
      400,
      "COC_XLSX_TEMPLATE",
      "请使用 COC七版半自动人物卡 v1.9.5（移动端）的“人物卡”工作表。",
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
  if (
    !String(read("I3")).includes("STR") ||
    !String(read("L3")).includes("DEX") ||
    read("B3") !== "姓名"
  )
    throw new ApiError(
      400,
      "COC_XLSX_TEMPLATE",
      "人物卡布局与 v1.9.5 模板不一致。",
    );
  const num = (address: string, min = 0, max = 99) => {
    const v = read(address);
    const n = Number(v);
    if (v === "" || !Number.isInteger(n) || n < min || n > max)
      throw new ApiError(
        400,
        "COC_XLSX_VALUE",
        `${address} 缺少有效数值或公式缓存。请先在 Excel/WPS 中打开并保存。`,
      );
    return n;
  };
  const stats: Stats = {
    STR: num("J3", 1),
    CON: num("J5", 1),
    SIZ: num("J7", 1),
    DEX: num("M3", 1),
    APP: num("M5", 1),
    INT: num("M7", 1),
    POW: num("P3", 1),
    EDU: num("P5", 1),
  };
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
    (!matchedOccupation ? `表格原职业：${read("C5")}（请守密人核对）\n` : "") +
    [
      "个人描述",
      "思想/信念",
      "重要之人",
      "意义非凡之地",
      "宝贵之物",
      "特点",
      "伤口/疤痕",
      "恐惧症/狂躁症",
    ]
      .map((label, i) => `${label}：${read("D" + (61 + i))}`)
      .join("\n") +
    "\n" +
    read("H61");
  const items = Array.from({ length: 10 }, (_, i) =>
    String(read("B" + (71 + i))),
  ).filter(Boolean);
  const weapons = Array.from({ length: 6 }, (_, i) =>
    ["D", "E", "I", "K", "N", "P"]
      .map((c) => read(c + (52 + i)))
      .filter(Boolean)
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
  const profile: Profile = profileSchema
    .extend({ name: z.string().trim().max(60) })
    .parse({
      name: String(read("C3")).slice(0, 60),
      age: num("C6", 15, 89),
      gender: String(read("F6")).slice(0, 40),
      era: String(read("F4")).slice(0, 60) || "1920年代",
      residence: String(read("C7")).slice(0, 120),
      birthplace: String(read("C8")).slice(0, 120),
      occupationId: occupation.id,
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
    });
  return {
    profile,
    stats,
    luck: num("M10", 0),
    resources: {
      hp: num("D10", 0, 50),
      mp: num("Q10", 0, 50),
      san: num("H10", 0),
      luck: num("M10", 0),
    },
    sourceHash: createHash("sha256").update(buffer).digest("hex"),
    warnings: [
      "导入只读取已保存的数值，不执行表格公式；随机／购点来源由玩家如实声明，未经平台验证。",
      "年龄属性调整、职业任选技能、经历包及成长数值请交守密人核对。",
      ...(!matchedOccupation
        ? [
            "未识别表格职业，暂用会计师模板显示技能点；原职业已保留在背景中，请守密人核对。",
          ]
        : []),
      ...(!profile.name ? ["表格中未填写调查员姓名，请在确认前补全。"] : []),
    ],
  };
}
