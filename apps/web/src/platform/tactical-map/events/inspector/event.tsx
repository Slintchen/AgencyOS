import { useId } from "react";
import type { Audience, Editor, Script } from "../types";
import { PointFields, SceneField, sceneFor, type Setting } from "./fields";
import { NextStep, StepList } from "./order";
import { Triggers } from "./triggers";

const audiences: Record<Audience["kind"], string> = {
  host: "仅主持",
  table: "全桌",
  scene: "场景内玩家",
  faction: "指定阵营",
  witnesses: "能看到目标格的玩家",
};

function AudienceFields({ editor, value, onChange }: Setting<Audience>) {
  const list = useId();
  const scene = "scene" in value ? value.scene : (editor.current?.home ?? editor.project.active);
  const factions = new Set(
    sceneFor(editor, scene)
      ?.pawns.map((pawn) => pawn.faction)
      .filter(Boolean),
  );
  function change(kind: Audience["kind"], scene: string) {
    if (kind === "faction")
      onChange({ kind, scene, faction: value.kind === "faction" ? value.faction : "" });
    else if (kind === "witnesses") onChange({ kind, scene, x: 0, y: 0 });
    else if (kind === "scene") onChange({ kind, scene });
    else onChange({ kind });
  }
  return (
    <>
      <label className="ei-field">
        可见范围
        <select
          aria-label="可见范围"
          value={value.kind}
          onChange={(e) => change(e.target.value as Audience["kind"], scene)}
        >
          {Object.entries(audiences).map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {"scene" in value && (
        <SceneField
          editor={editor}
          value={scene}
          label="可见场景"
          onChange={(id) => change(value.kind, id)}
        />
      )}
      {value.kind === "faction" && (
        <label className="ei-field">
          阵营
          <input
            required
            list={list}
            maxLength={24}
            value={value.faction}
            placeholder="输入或选择阵营"
            onChange={(e) => onChange({ ...value, faction: e.target.value })}
          />
          <datalist id={list}>
            {Array.from(factions, (name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </label>
      )}
      {value.kind === "witnesses" && (
        <PointFields
          zone
          scene={scene}
          editor={editor}
          value={value}
          onChange={({ x, y }) => onChange({ ...value, x, y })}
        />
      )}
    </>
  );
}

export function EventFields({ editor, event }: { editor: Editor; event: Script }) {
  const list = useId();
  const groups = new Set(editor.book.events.map((other) => other.branchGroup).filter(Boolean));
  return (
    <>
      <label className="ei-field">
        事件名称
        <input
          required
          maxLength={120}
          value={event.title}
          placeholder="未命名事件"
          onChange={(e) => editor.update({ ...event, title: e.target.value })}
        />
      </label>
      <Triggers editor={editor} event={event}>
        <NextStep editor={editor} event={event} steps={event.steps} />
      </Triggers>
      <AudienceFields
        editor={editor}
        value={event.audience}
        onChange={(audience) => editor.update({ ...event, audience })}
      />
      <label className="ei-check">
        演出时锁定玩家移动
        <input
          type="checkbox"
          checked={event.lockMovement ?? false}
          onChange={(e) => editor.update({ ...event, lockMovement: e.target.checked })}
        />
      </label>
      <label className="ei-field">
        互斥组
        <input
          value={event.branchGroup ?? ""}
          placeholder="不分组"
          maxLength={64}
          list={list}
          title="使用英文、数字、下划线、冒号或短横线"
          pattern="[a-zA-Z0-9_:\-]+"
          onChange={(e) => editor.update({ ...event, branchGroup: e.target.value || undefined })}
        />
        <datalist id={list}>
          {Array.from(groups, (group) => (
            <option key={group} value={group} />
          ))}
        </datalist>
      </label>
      <p>同一互斥组只执行其中一个事件。组名可用英文、数字、下划线、冒号和短横线。</p>
      <label className="ei-stack">
        主持备注
        <textarea
          aria-label="主持备注"
          rows={3}
          maxLength={4000}
          value={event.secretNotes ?? ""}
          placeholder="仅主持可见"
          onChange={(e) => editor.update({ ...event, secretNotes: e.target.value || undefined })}
        />
      </label>
      <p>所属场景 · {sceneFor(editor, event.home)?.name ?? "场景缺失"}</p>
      <StepList editor={editor} event={event} steps={event.steps} />
    </>
  );
}
