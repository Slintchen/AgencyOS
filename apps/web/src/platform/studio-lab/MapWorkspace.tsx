import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { StudioMapEditor } from "../tactical-map/StudioMapEditor";
import type { MapSource } from "../../../../../packages/studio-core/mapSource.js";
import type { Chapter, Draft } from "./local";
import { manuscriptWithMap, type MapEdit } from "./mapEdits";
import "./mapWorkspace.css";

export function downloadProject(name: string, data: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function MapWorkspace({
  edit,
  chapter,
  draft,
  commit,
  cancel,
}: {
  edit: MapEdit;
  chapter: Chapter;
  draft: Draft;
  commit: (next: Draft) => Promise<void>;
  cancel: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  const original = draft.library.find((r) => r.id === edit.item.id);
  const affected = draft.chapters.filter((c) => c.resources.includes(edit.item.id));
  const others = affected.filter((c) => c.id !== chapter.id);
  const label = (c: Chapter) =>
    `「${c.title || "未命名章节"}」${c.publicResources?.includes(edit.item.id) ? "（文字公开）" : ""}`;
  const use = edit.use === "setup" ? "随稿生成实桌模板" : "创作参考";
  async function save(source: MapSource) {
    if (others.length || original?.setup || edit.replacing) {
      const what = original?.setup
        ? "替换旧实桌模板"
        : edit.replacing
          ? "替换原地图工程"
          : "修改共用地图";
      const impact = affected.length
        ? `关联章节：${affected.map(label).join("、")}。`
        : "目前未关联章节。";
      if (
        !confirm(
          `${what}「${original?.name}」，用途为「${use}」。${impact}资源名称和说明也会更新。确定保存？`,
        )
      )
        throw Error("已取消保存，仍在编辑本次地图。");
    }
    await commit(manuscriptWithMap(draft, chapter, edit, source));
  }
  // A real overlay outside the manuscript keeps its native dialog and shortcuts out of the canvas.
  return createPortal(
    <section ref={root} className="studio-map-workspace" aria-label="章节地图编辑器" tabIndex={-1}>
      <div className="studio-map-context">
        <strong>
          {edit.item.name} · {use}
        </strong>
        {edit.forkOf
          ? "独立副本，仅替换本章，默认私有。"
          : others.length
            ? `共用：${affected.map(label).join("、")}。`
            : null}
        保存会一并写入剧本的未保存修改。
        {draft.formatVersion === 2 && (
          <>
            首次保存后升级至格式 3，旧版不可读。
            <button
              type="button"
              onClick={() => downloadProject(draft.title + "-格式2.agency-studio.json", draft)}
            >
              备份升级前原稿
            </button>
          </>
        )}
      </div>
      <StudioMapEditor
        source={edit.source}
        chapterTitle={chapter.title || "本章"}
        onSave={save}
        onCancel={() => {
          if (confirm("放弃本次地图修改，返回资源表单？剧本和独立地图草稿都不会被替换。")) cancel();
        }}
      />
    </section>,
    document.body,
  );
}
