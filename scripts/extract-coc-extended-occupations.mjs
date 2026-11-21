// Adds the extended occupation lists of the user-supplied blank sheets to occupations.json.
//
//   node scripts/extract-coc-extended-occupations.mjs <规则空白卡18.11.1.xlsx> <洛版空白卡v10.xlsx>
//   node scripts/generate-coc-occupations.mjs
//
// Occupation ids follow the sheets' 职业序号 (occ-N = 序号 N). 序号 2–115 are the core list
// already taken from COC.XLSX (v1.9.5) and are left untouched; the 18.11.1 list continues
// with supplement occupations 116–230 and the Luo v10 list adds 231–367. Both files are
// read-only and pinned by SHA-256; see knowledge-base/coc7/README.md.
import fs from "node:fs";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { formatJson } from "./format-json.mjs";

const sources = [
  {
    key: "COC.XLSX.18111",
    sha256: "dd68ec6f340b655d13049d0a85c9d0a4ca9e9952317680f74b49f72bb4a901ea",
    from: 116,
    to: 230,
  },
  {
    key: "COC.XLSX.LUO10",
    sha256: "58cf8f215c4373193c675a14f4692fa97a2b9c820d721a9821edadae8db6e08f",
    from: 231,
    to: 367,
    book: "洛版 v10 扩展职业",
  },
];
const stats = {
  力量: "STR",
  体质: "CON",
  体型: "SIZ",
  敏捷: "DEX",
  外貌: "APP",
  智力: "INT",
  意志: "POW",
  教育: "EDU",
};
const target = new URL("../apps/server/src/coc7/occupations.json", import.meta.url);

function text(cell) {
  let v = cell.master.value;
  if (v && typeof v === "object")
    v =
      "result" in v
        ? v.result
        : v.richText
          ? v.richText.map((r) => r.text).join("")
          : (v.text ?? "");
  return v === null || v === undefined ? "" : String(v).trim();
}
function formula(raw, id) {
  const m = raw.replace(/\s/g, "").match(/^教育×([24])(?:[＋+](.+)×2)?$/);
  const secondary = m?.[2]?.split("或").map((n) => stats[n]);
  if (!m || (m[1] === "2") !== !!secondary || secondary?.some((s) => !s))
    throw new Error(`${id} unparsed skill-point formula: ${raw}`);
  return { factor: Number(m[1]), secondary: secondary ?? [] };
}

const paths = process.argv.slice(2);
if (paths.length !== sources.length) {
  console.error(
    "Usage: node scripts/extract-coc-extended-occupations.mjs <18.11.1.xlsx> <洛版v10.xlsx>",
  );
  process.exit(1);
}
const extended = [];
for (const [i, source] of sources.entries()) {
  const buffer = fs.readFileSync(paths[i]);
  const hash = createHash("sha256").update(buffer).digest("hex");
  if (hash !== source.sha256)
    throw new Error(`${paths[i]}: SHA-256 ${hash} is not the pinned ${source.key}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const list = workbook.getWorksheet("职业列表");
  for (let row = 2; row <= list.rowCount; row++) {
    const index = Number(text(list.getCell(row, 1)));
    if (!Number.isInteger(index) || index < source.from || index > source.to) continue;
    const id = "occ-" + index;
    const name = text(list.getCell(row, 2)),
      credit = text(list.getCell(row, 4)),
      raw = text(list.getCell(row, 5)),
      skills = text(list.getCell(row, 7)),
      note = text(list.getCell(row, 13)) + text(list.getCell(row, 8));
    if (!name || !/^\d+-\d+$/.test(credit) || !skills)
      throw new Error(`${id} incomplete row ${row}`);
    // The 18.11.1 notes read "《书名》职业，使用前请征得KP同意。"
    const book = source.book ?? note.match(/^(.*?)职业[，,]?\s*使用前请征得KP同意/)?.[1];
    if (!book) throw new Error(`${id} has no source book note`);
    extended.push({
      id,
      name,
      credit,
      formula: raw.replace(/\+/g, "＋"),
      ...formula(raw, id),
      skills,
      book,
      ...(/使用前请征得KP同意/.test(note) ? { kpConsent: true } : {}),
      source: `${source.key}.职业列表.G${row}`,
    });
  }
  const count = extended.filter((o) => Number(o.id.slice(4)) >= source.from).length;
  if (count !== source.to - source.from + 1)
    throw new Error(`${source.key}: expected ${source.to - source.from + 1} rows, read ${count}`);
}
const current = JSON.parse(fs.readFileSync(target, "utf8"));
const core = current.filter((o) => Number(o.id.slice(4)) <= 115);
if (core.length !== 114) throw new Error("expected the 114 core occupations to stay in place");
fs.writeFileSync(target, formatJson([...core, ...extended]));
console.log(`occupations.json: ${core.length} core + ${extended.length} extended occupations.`);
