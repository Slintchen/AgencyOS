// SPDX-License-Identifier: MIT
import { createHash } from "node:crypto";
import type { ModuleStorage } from "@agencyos/module-sdk";
import type { WidgetLike } from "./index.js";

type Template = {
  _id: string;
  sourceTemplateId?: string | null;
  name: string;
  widgets: WidgetLike[];
};
type Sheet = {
  _id: string;
  tableId: string;
  ownerId: string;
  characterName: string;
  values: Record<string, unknown>;
};

const commonNames = [
  ["侦查", "侦察", "spot", "spothidden"],
  ["图书馆使用", "图书馆", "library", "libraryuse"],
  ["斗殴", "格斗斗殴", "brawl"],
  ["手枪", "射击手枪", "handgun"],
  ["力量", "str"],
  ["体质", "con"],
  ["体型", "siz"],
  ["敏捷", "dex"],
  ["外貌", "app"],
  ["智力", "int", "灵感"],
  ["意志", "pow"],
  ["教育", "edu", "知识"],
  ["幸运", "luck", "luk"],
  ["HP", "生命", "生命值", "体力", "血量"],
  ["MP", "魔法值", "魔力"],
  ["SAN", "理智", "理智值"],
];

// .st has its own grammar. An arbitrary label must never be interpolated as command syntax.
const safeName = (name: string) =>
  /^[a-zA-Z\p{Script=Han}]{1,24}$/u.test(name) && !Object.hasOwn(Object.prototype, name);

function numericValue(raw: unknown, kind: string) {
  if (kind === "resource" && raw && typeof raw === "object" && "current" in raw) raw = raw.current;
  if (typeof raw === "string" && raw.trim()) raw = Number(raw);
  if (typeof raw !== "number" || !Number.isSafeInteger(Math.trunc(raw))) return null;
  return Math.trunc(raw);
}

/** The caller checks live table membership; module storage contains only the template and sheets. */
export async function diceSheet(
  storage: Pick<ModuleStorage, "collection">,
  tableId: string,
  userId: string,
) {
  const template = await storage.collection<Template>("dice-chatTableTemplates").findOne(
    { _id: tableId },
    {
      projection: {
        sourceTemplateId: 1,
        name: 1,
        "widgets.id": 1,
        "widgets.key": 1,
        "widgets.kind": 1,
        "widgets.label": 1,
        "widgets.see": 1,
        "widgets.defaultValue": 1,
      },
    },
  );
  if (!template) return null;
  const widgets = template.widgets.filter(
    (w) => w.see === "all" && ["number", "dots", "resource"].includes(w.kind),
  );
  if (!widgets.length) return null;
  const projection = Object.fromEntries(widgets.map((w) => [`values.${w.key}`, 1]));
  const sheet = await storage
    .collection<Sheet>("dice-chatCustomSheets")
    .findOne(
      { _id: `${tableId}:${userId}`, tableId, ownerId: userId },
      { projection: { characterName: 1, ...projection } },
    );
  if (!sheet) return null;

  const values: Record<string, number> = {};
  const aliases: Record<string, string> = {};
  for (const w of widgets) {
    const raw = Object.hasOwn(sheet.values ?? {}, w.key) ? sheet.values[w.key] : w.defaultValue;
    const value = numericValue(raw, w.kind);
    if (value === null) continue;
    const label = w.label.trim();
    const parts = [label, ...label.split(/[ /／()（）]+/u), w.key].filter(safeName);
    const name = parts.find((part) => !Object.hasOwn(aliases, part.toLowerCase()));
    if (!name) continue;
    values[name] = value;
    for (const part of parts) {
      aliases[part.toLowerCase()] ??= name;
      aliases[part] ??= name;
    }
  }
  // Only supply synonyms after the template's own labels and keys have been resolved.
  for (const names of commonNames) {
    const existing = names.map((name) => aliases[name.toLowerCase()]).find(Boolean);
    if (!existing) continue;
    for (const name of names) aliases[name.toLowerCase()] ??= existing;
  }
  if (!Object.keys(values).length) return null;

  // One mutable document per seat: a new character or template can reuse the same Mongo _id.
  // Do not expose the character's name or reset manual edits on a value or layout change.
  const fields = widgets.map((w) => [w.id, w.key, w.kind]).sort(([a], [b]) => a.localeCompare(b));
  const cardId = createHash("sha256")
    .update(
      JSON.stringify([
        sheet._id,
        sheet.characterName,
        template.sourceTemplateId,
        template.name,
        fields,
      ]),
    )
    .digest("hex");
  return { cardId, values, aliases };
}
