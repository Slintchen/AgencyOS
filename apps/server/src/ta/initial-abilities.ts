import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { ApiError } from "../sdk/index.js";
import type { QualityId } from "./domain.js";
import { createTerminology } from "./terminology.js";

type AbilityTemplate = {
  name: string;
  trigger: string;
  quality: QualityId;
  onSuccess: string;
  onFailure: string;
  extraCondition: string;
  extraEffect: string;
  sourceReference: string;
  practiced: boolean;
  question: string;
  answers: { text: string; code: string; progress: number; capacity: number }[];
};
type Ability = {
  id: string;
  en: string;
  zh: string;
  quality: QualityId;
  template?: AbilityTemplate;
};
type Anomaly = { id: string; sources: string[]; abilities: Ability[] };
const root = (path: string) => fileURLToPath(new URL("../../../../" + path, import.meta.url));
const plain = (text: string) => text.replace(/\*\*|`/g, "").trim();
const english = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

export async function createInitialAbilities() {
  const [catalogText, indexText, manifestText, book] = await Promise.all([
    readFile(root("knowledge-base/data/arc-catalog.json"), "utf8"),
    readFile(root("knowledge-base/data/source-index.json"), "utf8"),
    readFile(root("knowledge-base/data/source-manifest.json"), "utf8"),
    readFile(root("sources/triangle-agency-zh/最终交付_v22/triangle_agency_zh.md")),
  ]);
  const catalog = JSON.parse(catalogText),
    index = JSON.parse(indexText),
    manifest = JSON.parse(manifestText);
  if (
    catalog.source_commit !== index.commit ||
    index.commit !== manifest.commit ||
    createHash("sha256").update(book).digest("hex") !==
      manifest.books.find((b: any) => b.id === "TA")?.sha256
  )
    throw new Error("Initial ability source baseline mismatch.");
  const lines = book
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  catalog.purpose =
    "Player initial ARC catalog with structured ability templates from locked TA.038–TA.046; templates contain no Playwall document bodies and do not execute ability effects.";
  const templates = new Map<string, AbilityTemplate[]>();
  for (const anomaly of catalog.anomalies as Anomaly[]) {
    const unit = index.units.find((u: any) => u.id === anomaly.sources[0]);
    if (!unit || !/^TA\.0(?:3[89]|4[0-6])$/.test(unit.id))
      throw new Error("Invalid initial ability source.");
    const section = lines.slice(unit.line_start - 1, unit.line_end);
    const starts = anomaly.abilities.map((ability) =>
      section.findIndex(
        (line) => /^#{2,3} /.test(line) && english(line).includes(english(ability.en)),
      ),
    );
    if (starts.some((start, i) => start < 0 || (i > 0 && start <= starts[i - 1])))
      throw new Error("Missing initial ability heading: " + anomaly.id);
    const sharedGun =
      anomaly.id === "gun"
        ? section
            .slice(section.findIndex((line) => line === "## 枪（The Gun）") + 1, starts[0])
            .join("\n")
            .trim()
        : "";
    const items = anomaly.abilities.map((ability, i) => {
      const block = section
        .slice(starts[i] + 1, starts[i + 1] ?? section.length)
        .join("\n")
        .replace(/\n---\s*$/, "")
        .trim();
      const questionAt = block.search(
        /^(?:#{3,4}.*(?:自我评估|问答索引)|>\s*\*\*(?:角色问答|仅由你)|(?:>\s*)?\*\*(?:Q|问)[：:])/m,
      );
      if (questionAt < 0) throw new Error("Missing ability question: " + ability.id);
      const effects = block.slice(0, questionAt).trim(),
        questionBlock = block.slice(questionAt);
      const bullets = [...effects.matchAll(/^- \*\*([^*]+)\*\*/gm)];
      const fields = bullets.map((match, j) => ({
        label: plain(match[1]).replace(/[：:]$/, ""),
        text: plain(
          effects.slice(match.index! + match[0].length, bullets[j + 1]?.index ?? effects.length),
        ),
      }));
      const question = questionBlock.match(/^(?:>\s*)?\*\*(?:Q|问)[：:]\*\*(.*)$/m)?.[1];
      const answers = questionBlock
        .split("\n")
        .filter((line) => line.includes("□"))
        .map((line) => {
          const code = line.match(/\b[A-Z]\d{1,2}\b/)?.[0];
          const text = line.startsWith("|") ? line.split("|")[1] : line.slice(0, line.indexOf("`"));
          return {
            text: plain(text.replace(/^>\s*|^-\s*|\*\*A[：:]\*\*/g, "").trim()),
            code: code ?? "",
            progress: 0,
            capacity: (line.match(/□/g) ?? []).length,
          };
        });
      const extra = fields.filter((f) => f.label !== "成功时" && f.label !== "失败时");
      const template: AbilityTemplate = {
        name: ability.zh,
        quality: ability.quality,
        trigger: plain(
          [sharedGun, effects.slice(0, bullets[0]?.index ?? 0)].filter(Boolean).join("\n\n"),
        ),
        onSuccess: fields.find((f) => f.label === "成功时")?.text ?? "",
        onFailure: fields.find((f) => f.label === "失败时")?.text ?? "",
        extraCondition: extra.map((f) => f.label).join("；"),
        extraEffect: extra.map((f) => `${f.label}：${f.text}`).join("\n\n"),
        sourceReference: `${unit.id} · 印刷页 ${unit.printed_pages} · ${index.commit.slice(0, 7)}`,
        practiced: false,
        question: plain(
          (questionBlock.includes("仅由你回答") ? "（仅由你回答）" : "") + (question ?? ""),
        ),
        answers,
      };
      if (
        !template.trigger ||
        !template.onSuccess ||
        !template.onFailure ||
        !template.question ||
        answers.length !== 2 ||
        answers.some((a) => !a.code || a.capacity < 1 || !a.text)
      )
        throw new Error("Incomplete initial ability: " + ability.id);
      ability.template = template;
      return template;
    });
    templates.set(anomaly.id, items);
  }
  const terminology = await createTerminology();
  terminology.applyCatalog(catalog);
  catalog.terminology = { source: terminology.source, terms: terminology.terms };
  return {
    catalog,
    has: (id: string) => templates.has(id),
    make: (id: string) => {
      const items = templates.get(id);
      if (!items) throw new ApiError(400, "INVALID_ANOMALY", "请选择规则书中的异常共鸣。");
      return items.map((template) => ({ id: randomUUID(), ...structuredClone(template) }));
    },
  };
}
