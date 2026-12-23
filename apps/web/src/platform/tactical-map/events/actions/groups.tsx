import { useId } from "react";
import { spawnGroups } from "../../spawnGroups";
import { sceneFor, type Field } from "../inspector/fields";
import { walkSteps } from "../tree";
import type { Editor } from "../types";
import { indexProject } from "../validation/references";

// Templates can reuse a pawn id in different scenes. Only offer the actor the
// runtime would resolve, never two identical values in the select or checklist.
export function pawnOptions({ current, project }: Editor, scene?: string) {
  const home = current?.home ?? project.active;
  const { owner } = indexProject(project);
  let duplicates = false;
  const rooms = project.rooms.map(({ id, history }) => {
    const { name, pawns } = history.scene;
    const options = pawns.filter((pawn) => owner(home, pawn.id, scene) === id);
    if (pawns.length !== options.length) duplicates = true;
    return { id, name, pawns: options };
  });
  rooms.sort((a, b) => Number(b.id === home) - Number(a.id === home));
  return { rooms, duplicates };
}

type PawnOptions = Pick<ReturnType<typeof pawnOptions>, "rooms">;

export function PawnField({ rooms, value, onChange }: Field<string> & PawnOptions) {
  const missing = !rooms.some((r) => r.pawns.some((p) => p.id === value));
  return (
    <label className="ei-field">
      目标棋子
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {missing && (
          <option value={value} disabled>
            请选择棋子
          </option>
        )}
        {rooms.map(
          ({ id, name, pawns }) =>
            pawns.length > 0 && (
              <optgroup key={id} label={name}>
                {pawns.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name || "未命名棋子"} · ({p.x}, {p.y})
                  </option>
                ))}
              </optgroup>
            ),
        )}
      </select>
    </label>
  );
}

// A previous step (including one inside a branch) may create the destination at run time.
// Offer it by name, but don't count it as an available point on the initial map.
export function groupsFor(editor: Editor, scene: string) {
  const groups = new Map(
    spawnGroups(sceneFor(editor, scene)?.spawns).map((g) => [g.name, g.count]),
  );
  for (const event of editor.book.events) {
    for (const step of walkSteps(event.steps)) {
      if (step.kind !== "tactical_action" || step === editor.step) continue;
      const a = step.action;
      if (a.op !== "cell" || a.kind !== "spawn" || a.scene !== scene) continue;
      const name = (a.group ?? "入口").trim();
      if (name && !groups.has(name)) groups.set(name, 0);
    }
  }
  return groups;
}

export function GroupField({
  editor,
  scene,
  value,
  onChange,
  count,
}: Field<string> & {
  editor: Editor;
  scene: string;
  count?: number;
}) {
  const id = useId();
  const groups = groupsFor(editor, scene);
  const points = groups.get(value) ?? 0;
  return (
    <>
      <label className="ei-field">
        集结点组
        <input
          list={id}
          value={value}
          required
          maxLength={30}
          placeholder="选择或输入组名"
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            if (value !== value.trim()) onChange(value.trim());
          }}
        />
        <datalist id={id}>
          {Array.from(groups, ([name, n]) => (
            <option key={name} value={name}>
              {n ? `${n} 个集结点` : "由事件设置"}
            </option>
          ))}
        </datalist>
      </label>
      {count !== undefined && (
        <p>
          {points ? `地图上有 ${points} 个同组集结点。` : "请在地图或前置步骤中设置同组集结点。"}
          {count > points && "执行时若可用落点不足，全员将留在原处。"}
        </p>
      )}
    </>
  );
}

export function PawnChecklist({
  rooms,
  value,
  onChange,
  label,
  empty,
}: Field<string[]> & PawnOptions & { label: string; empty: string }) {
  const selected = new Set(value);
  const available = new Set(rooms.flatMap((r) => r.pawns.map((p) => p.id)));
  const toggle = (id: string) =>
    onChange(selected.has(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <div role="group" aria-label={label}>
      <div className="ev-action-count">
        {label} · 已选 {value.length} / 128
      </div>
      <div className="ev-action-list">
        {value
          .filter((id) => !available.has(id))
          .map((id, i) => (
            <label key={i}>
              <input type="checkbox" checked onChange={() => toggle(id)} />
              棋子不可用或编号重复 · 取消勾选以移除
            </label>
          ))}
        {rooms.map(
          ({ id, name, pawns }) =>
            pawns.length > 0 && (
              <div key={id}>
                <strong>{name}</strong>
                {pawns.map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={selected.has(p.id)}
                      disabled={!selected.has(p.id) && value.length >= 128}
                      onChange={() => toggle(p.id)}
                    />
                    <span>{p.name || "未命名棋子"}</span>
                    <small>
                      ({p.x}, {p.y})
                    </small>
                  </label>
                ))}
              </div>
            ),
        )}
        {!available.size && <p>{empty}</p>}
      </div>
    </div>
  );
}
