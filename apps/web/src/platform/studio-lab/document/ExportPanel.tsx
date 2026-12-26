import { useMemo, useState } from "react";
import { BookOpen, LockKeyhole } from "lucide-react";
import {
  adaptedRules,
  ruleKey,
  ruleLabel,
} from "../../../../../../packages/studio-core/adaptations.js";
import {
  projectDocument,
  type ProjectDocument,
} from "../../../../../../packages/studio-core/projectDocument.js";
import type { Draft } from "../local";
import { documentMarkdown } from "./markdown";
import { PrintView, printDocument } from "./PrintView";
import { documentWord } from "./word";
import "./panel.css";

function saveDocument(doc: ProjectDocument, format: "md" | "docx") {
  const file =
    format === "md"
      ? new Blob([documentMarkdown(doc)], { type: "text/markdown;charset=utf-8" })
      : new Blob([new Uint8Array(documentWord(doc))], {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
  const link = document.createElement("a");
  const url = URL.createObjectURL(file);
  try {
    link.download = `${doc.fileStem}.${format}`;
    link.href = url;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

type Audience = ProjectDocument["audience"];

export function ExportPanel({ draft, currentId }: { draft: Draft; currentId: string }) {
  const [audience, setAudience] = useState<Audience>("player");
  const [ruleId, setRuleId] = useState("");
  const [selected, setSelected] = useState(() => new Set([currentId]));
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState("");
  const player = audience === "player";
  const total = draft.chapters.length;
  // Documents have no live module; a map binding alone cannot add printable notes.
  const rules = useMemo(() => (player ? [] : adaptedRules(draft, null)), [draft, player]);
  const adaptation = rules.find((rule) => ruleKey(rule) === ruleId);

  // Compute the preview and every export from the same immutable selection.
  // Never fall back to the last successful document (it may have been private).
  const doc = useMemo(() => {
    if (!selected.size) return;
    try {
      return projectDocument(draft, {
        audience,
        chapterIds: [...selected],
        ...(adaptation ? { adaptation } : {}),
      });
    } catch {
      return undefined;
    }
  }, [draft, audience, selected, adaptation]);

  function select(ids: Set<string>) {
    setError("");
    setConfirmAll(false);
    setSelected(ids);
  }
  function switchAudience(next: Audience) {
    if (audience === next) return;
    setAudience(next);
    setRuleId("");
    select(new Set([currentId]));
  }
  function selectAll() {
    select(new Set(draft.chapters.map((c) => c.id)));
  }
  function output(format: "md" | "docx" | "print") {
    if (!doc || confirmAll) return;
    setError("");
    try {
      if (format === "print") printDocument(doc);
      else saveDocument(doc, format);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法生成文档，请重试。");
    }
  }

  return (
    <div className="edition-panel">
      <div className="edition-settings">
        <div className="edition-audience" role="group" aria-label="文档类型">
          <button aria-pressed={player} onClick={() => switchAudience("player")}>
            <BookOpen />
            玩家讲义
          </button>
          <button aria-pressed={!player} onClick={() => switchAudience("host")}>
            <LockKeyhole />
            主持稿
          </button>
        </div>
        {player ? (
          <p>
            仅含所选章的标题、公开描述、人物对白、分支文字和本章授权资料。分享前请核对预览，避免剧透。
          </p>
        ) : (
          <p className="edition-warning">
            <strong>仅供主持人使用，请勿发给玩家。</strong>
            包含主持笔记、分支去向、大纲、附录和资源索引。全选时还包括未关联资源。
          </p>
        )}
        {!player && rules.length > 0 && (
          <label className="edition-rule">
            <strong>规则适配</strong>
            <select
              value={adaptation ? ruleId : ""}
              onChange={(event) => {
                setError("");
                setRuleId(event.target.value);
              }}
            >
              <option value="">不附适配</option>
              {rules.map((rule) => (
                <option key={ruleKey(rule)} value={ruleKey(rule)}>
                  {ruleLabel(rule)}
                </option>
              ))}
            </select>
            {adaptation && <small>仅附所选章及关联人物的适配原文，未做规则校验。</small>}
          </label>
        )}
        <div className="edition-count">
          <strong>选择章节</strong>
          <span aria-live="polite">
            已选 {selected.size} / {total} 章
          </span>
        </div>
        <div className="edition-shortcuts">
          <button onClick={() => select(new Set([currentId]))}>仅当前章</button>
          <button
            disabled={confirmAll || selected.size === total}
            onClick={() => {
              if (player && total > 1) setConfirmAll(true);
              else selectAll();
            }}
          >
            全选章节
          </button>
          <button disabled={!selected.size} onClick={() => select(new Set())}>
            清空选择
          </button>
        </div>
        {confirmAll && (
          <div className="edition-warning" role="alert">
            <p>全部 {total} 章的标题和公开内容都将写入讲义，可能提前揭示后续剧情。</p>
            <div className="edition-shortcuts">
              <button onClick={selectAll}>确认全选</button>
              <button onClick={() => setConfirmAll(false)}>取消</button>
            </div>
          </div>
        )}
        <div className="edition-chapters" role="group" aria-label="选择章节">
          {draft.chapters.map((chapter, index) => (
            <label key={chapter.id}>
              <input
                type="checkbox"
                checked={selected.has(chapter.id)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(chapter.id);
                  else next.delete(chapter.id);
                  select(next);
                }}
              />
              <span>
                {index + 1} · {chapter.title || "未命名章节"}
              </span>
              {chapter.id === currentId && <small>当前章</small>}
            </label>
          ))}
        </div>
      </div>
      <div className="edition-sheet">
        <strong>文档预览</strong>
        {doc ? (
          <section key={audience} className="edition-pages" aria-label="文档预览" tabIndex={0}>
            <PrintView doc={doc} />
          </section>
        ) : (
          <p role="alert" className="edition-warning">
            {selected.size ? "无法生成文档，请核对所选章节和资源授权。" : "请至少选择一章。"}
          </p>
        )}
      </div>
      <div className="edition-output">
        <p>
          仅在本机生成纯文字文档，不含图片、地图源稿或地图联动。另存 PDF
          前建议关闭浏览器的页眉和页脚。
        </p>
        {error && (
          <p role="alert" className="edition-warning">
            {error}
          </p>
        )}
        <div className="edition-actions">
          <button className="outline" disabled={!doc || confirmAll} onClick={() => output("md")}>
            导出 Markdown
          </button>
          <button className="outline" disabled={!doc || confirmAll} onClick={() => output("docx")}>
            导出 Word
          </button>
          <button className="primary" disabled={!doc || confirmAll} onClick={() => output("print")}>
            打印 / 另存 PDF
          </button>
        </div>
      </div>
    </div>
  );
}
