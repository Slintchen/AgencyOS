import * as React from "react";
import { ruleLabel } from "../../../../packages/studio-core/adaptations.js";

type Row = { label: string; text: string };
type Entry = { title: string; rows: Row[] };
export type ChapterRules = { label: string; version: number; entries: Entry[] };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function present(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

const checks = { check: "检定", difficulty: "难度", success: "成功", failure: "失败" };
const stats = { stats: "人物数值" };

// The published snapshot is readable without the module. Never resolve field keys as commands,
// or apply a newer module's declaration to an older release.
function rowsOf(
  item: Record<string, unknown>,
  labels: typeof checks | typeof stats,
  version: number,
) {
  const rows: Row[] = [];
  for (const [key, label] of Object.entries(labels)) {
    const text = item[key];
    if (present(text)) rows.push({ label: version === 1 ? label : key, text });
  }
  if (Array.isArray(item.fields)) {
    for (const field of item.fields) {
      if (!record(field) || !present(field.key)) continue;
      const { value } = field;
      if (present(value) || typeof value === "boolean" || Number.isFinite(value)) {
        rows.push({ label: `扩展字段 · ${field.key}`, text: String(value) });
      }
    }
  }
  return rows;
}

// Build a temporary index for the host only. Block IDs are local to a chapter; a person's
// numbers follow their binding even when the person's description is public in that chapter.
export function chapterRuleReader(release: Record<string, unknown>) {
  if (!record(release.adaptation)) return;
  const { module, edition, version, blocks, people } = release.adaptation;
  if (
    !present(module) ||
    module !== release.module ||
    (edition !== undefined && !present(edition)) ||
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version > 65535 ||
    !Array.isArray(blocks) ||
    !Array.isArray(people)
  )
    return;

  const label = ruleLabel({ module, edition });
  const byChapter = new Map<string, Map<string, Row[]>>();
  const byPerson = new Map<string, Row[]>();
  for (const item of blocks) {
    if (!record(item) || !present(item.chapterId) || !present(item.blockId)) continue;
    const rows = rowsOf(item, checks, version);
    if (!rows.length) continue;
    const page = byChapter.get(item.chapterId) ?? new Map<string, Row[]>();
    page.set(item.blockId, rows);
    byChapter.set(item.chapterId, page);
  }
  for (const item of people) {
    if (!record(item) || !present(item.resourceId)) continue;
    const rows = rowsOf(item, stats, version);
    if (rows.length) byPerson.set(item.resourceId, rows);
  }

  return (
    chapter: Record<string, unknown>,
    library: ReadonlyMap<string, unknown>,
  ): ChapterRules | undefined => {
    if (!present(chapter.id)) return;
    const entries: Entry[] = [];
    const page = byChapter.get(chapter.id);
    if (page && Array.isArray(chapter.blocks)) {
      for (const [index, block] of chapter.blocks.entries()) {
        if (!record(block) || !present(block.id)) continue;
        const rows = page.get(block.id);
        if (!rows) continue;
        const text = present(block.text) ? block.text.trim().replace(/\s+/g, " ") : "";
        const excerpt = text.length > 48 ? `${text.slice(0, 48)}…` : text;
        entries.push({ title: `第 ${index + 1} 块${excerpt ? ` · ${excerpt}` : ""}`, rows });
      }
    }
    if (Array.isArray(chapter.resources)) {
      for (const id of chapter.resources) {
        const rows = byPerson.get(id);
        const person = library.get(id);
        if (rows && record(person) && person.kind === "人物" && present(person.name)) {
          entries.push({ title: `人物 · ${person.name}`, rows });
        }
      }
    }
    return entries.length ? { label, version, entries } : undefined;
  };
}

export function HostChapterRules({ rules }: { rules?: ChapterRules }) {
  if (!rules?.entries.length) return null;
  return (
    <div className="chapter-rules">
      <h4>规则适配 · {rules.label} · 仅主持可见</h4>
      <small>
        {rules.version !== 1 && `格式 v${rules.version}，仅显示原值。`}
        仅供裁定参考，不会自动检定。
      </small>
      {rules.entries.map(({ title, rows }, index) => (
        <div className="chapter-rule-entry" key={index}>
          <strong>{title}</strong>
          <dl>
            {rows.map(({ label, text }, i) => (
              <React.Fragment key={i}>
                <dt>{label}</dt>
                <dd>{text}</dd>
              </React.Fragment>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}
