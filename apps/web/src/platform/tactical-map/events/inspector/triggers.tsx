import type { ReactNode } from "react";
import { Pencil, Trash2 } from "lucide-react";
import type { Point } from "../../model";
import { PawnChecklist } from "../actions/groups";
import { resolveBindings } from "../map/bindings";
import { newId, type Binding, type Editor, type Script, type Trigger } from "../types";
import { indexProject } from "../validation/references";
import { IconButton, NumberField, PointFields, SceneField, sceneFor, type Setting } from "./fields";
import { useIssueSelection, useIssueTarget } from "./focus";
import { CompareFields, comparison } from "./values";

type Mode = Trigger["type"] | Binding["kind"];
const modes: Record<Mode, string> = {
  enter_zone: "踏入事件格",
  interact: "相邻时主动交互",
  watch: "场外 · 监听变量",
  manual: "主持手动触发",
  enter_scene: "进入场景",
  teleport: "传送后",
  round: "达到指定回合",
};

function summary(editor: Editor, trigger: Trigger) {
  const title = modes[trigger.type];
  switch (trigger.type) {
    case "round":
      return `第 ${trigger.round} 回合起`;
    case "enter_scene": {
      const scene = sceneFor(editor, trigger.scene)?.name ?? "场景缺失";
      return `${title} · ${scene}${trigger.ids ? ` · 指定 ${trigger.ids.length} 人到齐` : ""}`;
    }
    case "enter_zone":
      return `${title} (${trigger.x}, ${trigger.y}) · ${sceneFor(editor, trigger.scene)?.name ?? "场景缺失"}`;
    default:
      return title;
  }
}

function Interaction({
  editor,
  value,
  scene,
  onChange,
}: Setting<Extract<Binding, { kind: "interact" }>> & { scene: string }) {
  const pawns = sceneFor(editor, scene)?.pawns ?? [];
  const chosen = pawns.find((pawn) => pawn.id === value.pawnId);
  return (
    <>
      <label className="ei-field">
        交互目标
        <select
          aria-label="交互目标"
          value={value.pawnId ?? ""}
          onChange={(e) => {
            const target = pawns.find((pawn) => pawn.id === e.target.value);
            const anchor = target ?? chosen ?? value.point;
            onChange({ ...value, pawnId: target?.id, point: { x: anchor.x, y: anchor.y } });
          }}
        >
          <option value="">固定地格</option>
          {value.pawnId && !chosen && (
            <option value={value.pawnId} disabled>
              棋子缺失
            </option>
          )}
          {pawns.map((pawn) => (
            <option key={pawn.id} value={pawn.id}>
              跟随 · {pawn.name} ({pawn.x}, {pawn.y})
            </option>
          ))}
        </select>
      </label>
      {!chosen && (
        <PointFields
          editor={editor}
          value={value.point}
          scene={scene}
          onChange={(point) => onChange({ ...value, pawnId: undefined, point })}
        />
      )}
      <label className="ei-field">
        距离（格）
        <NumberField
          label="可交互距离（格）"
          min={0}
          max={64}
          decimal
          value={value.range}
          onChange={(range) => onChange({ ...value, range })}
        />
      </label>
    </>
  );
}

function ArrivalGroup({ editor, value, onChange }: Setting<string[]>) {
  const { playerIds } = indexProject(editor.project);
  const rooms = editor.project.rooms.map(({ id, history: { scene } }) => ({
    id,
    name: scene.name,
    pawns: scene.pawns.filter((pawn) => playerIds.has(pawn.id)),
  }));
  return (
    <>
      <PawnChecklist
        label="到场组"
        empty="请先放置编号唯一的玩家棋子。"
        rooms={rooms}
        value={value}
        onChange={onChange}
      />
      <p>至少选择一人。组员进入场景，且全组棋子都已到场并可见时触发。</p>
    </>
  );
}

function TriggerFields({ editor, value, onChange }: Setting<Trigger>) {
  switch (value.type) {
    case "enter_scene":
      return (
        <>
          <SceneField
            editor={editor}
            value={value.scene}
            onChange={(scene) => onChange({ ...value, scene })}
          />
          <label className="ei-check">
            仅限指定玩家到齐
            <input
              type="checkbox"
              checked={!!value.ids}
              onChange={(e) => onChange({ ...value, ids: e.target.checked ? [] : undefined })}
            />
          </label>
          {value.ids && (
            <ArrivalGroup
              editor={editor}
              value={value.ids}
              onChange={(ids) => onChange({ ...value, ids })}
            />
          )}
        </>
      );
    case "enter_zone":
      return (
        <>
          <SceneField
            editor={editor}
            value={value.scene}
            onChange={(scene) => onChange({ ...value, scene, x: 0, y: 0 })}
          />
          <PointFields
            zone
            editor={editor}
            scene={value.scene}
            value={value}
            onChange={({ x, y }) => onChange({ ...value, x, y })}
          />
          <label className="ei-field">
            半径（格）
            <NumberField
              label="半径（格）"
              min={0}
              max={64}
              decimal
              value={value.radius}
              onChange={(radius) => onChange({ ...value, radius })}
            />
          </label>
        </>
      );
    case "round":
      return (
        <label className="ei-field">
          起始回合
          <NumberField
            label="起始回合"
            min={1}
            max={100000}
            value={value.round}
            onChange={(round) => onChange({ ...value, round })}
          />
        </label>
      );
    default:
      return null;
  }
}

export function Triggers({
  editor,
  event,
  children,
}: {
  editor: Editor;
  event: Script;
  children: ReactNode;
}) {
  const { triggers, binding, home } = event;
  // An interaction or watch is a local shortcut for one manual trigger, never a new server type.
  const manual = triggers.find((trigger) => trigger.type === "manual");
  const issue =
    editor.focusIssue?.eventId === event.id && !editor.focusIssue.stepId
      ? editor.focusIssue
      : undefined;
  const match = issue?.path.match(/^events\[\d+\]\.(binding|triggers)(?:\[(\d+)\])?/);
  const target = match && (match[1] === "binding" ? manual : triggers[Number(match[2])]);
  const [selectedId, setSelectedId] = useIssueSelection(issue, target?.id);
  const current =
    triggers.find((trigger) => trigger.id === selectedId) ?? (binding && manual) ?? triggers[0];
  const focusTrigger = !!match && (!target || target === current);
  const reveal = useIssueTarget(focusTrigger ? issue : undefined);
  const bound = manual && current === manual ? binding : undefined;
  const mode = bound?.kind ?? current?.type;
  const limit = triggers.length >= 32;
  const zones = triggers.filter((trigger) => trigger.type === "enter_zone");
  function apply(next: Script, id?: string) {
    const book = resolveBindings(editor.book, next, editor.project);
    if (!book) return;
    editor.change(book, { eventId: event.id });
    setSelectedId(id);
  }
  function replace(trigger: Trigger, nextBinding = binding) {
    const list = triggers.map((item) => (item === current ? trigger : item));
    apply({ ...event, binding: nextBinding, triggers: list }, trigger.id);
  }
  function changeMode(next: Mode, adding: boolean) {
    const previous = adding ? undefined : current;
    const id = previous?.id ?? newId();
    const point: Point =
      previous?.type === "enter_zone" && previous.scene === home
        ? { x: previous.x, y: previous.y }
        : !adding && bound?.kind === "interact"
          ? bound.point
          : { x: 0, y: 0 };
    let nextBinding = !adding && bound ? undefined : binding;
    let trigger: Trigger;
    switch (next) {
      case "enter_zone":
        trigger = { id, type: next, scene: home, ...point, radius: 0 };
        break;
      case "enter_scene":
        trigger = { id, type: next, scene: home };
        break;
      case "round":
        trigger = { id, type: next, round: 1 };
        break;
      case "interact":
        nextBinding = {
          kind: next,
          point: { x: Math.round(point.x), y: Math.round(point.y) },
          range: 1,
        };
        trigger = { id, type: "manual" };
        break;
      case "watch":
        nextBinding = { kind: next, condition: comparison(editor) };
        trigger = { id, type: "manual" };
        break;
      default:
        trigger = { id, type: next };
    }
    const list = previous
      ? triggers.map((item) => (item === previous ? trigger : item))
      : [...triggers, trigger];
    apply({ ...event, triggers: list, binding: nextBinding }, id);
  }
  function choices(adding: boolean) {
    return Object.entries(modes).map(([key, text]) => {
      const local = key === "interact" || key === "watch";
      const elsewhere = (type: Trigger["type"]) =>
        triggers.some((item) => item.type === type && (adding || item !== current));
      const duplicate =
        key === "manual" || local
          ? elsewhere("manual")
          : key === "teleport" && elsewhere("teleport");
      return (
        <option key={key} value={key} disabled={duplicate}>
          {text}
        </option>
      );
    });
  }
  const interaction = bound?.kind === "interact";
  return (
    <>
      <label className="ei-field">
        触发方式
        <select
          aria-label="触发方式"
          ref={!target ? reveal : undefined}
          data-ei-issue={(!target && focusTrigger) || undefined}
          value={mode ?? ""}
          onChange={(e) => changeMode(e.target.value as Mode, false)}
        >
          {!mode && (
            <option value="" disabled>
              请选择触发方式
            </option>
          )}
          {choices(false)}
        </select>
      </label>
      {(!mode || mode === "enter_zone" || interaction) && (
        <div className="ei-map">
          <div className="ei-row">
            <strong>{interaction ? "绑定 1 个交互点" : `绑定 ${zones.length} 个地格`}</strong>
            <button
              type="button"
              className="ei-outline"
              aria-pressed={editor.tool === "paint"}
              disabled={!!binding && !interaction}
              title={
                binding && !interaction ? "请在「触发器与坐标」中设置单个地格" : "在地图上绘制绑定"
              }
              onClick={() => editor.setTool(editor.tool === "paint" ? "select" : "paint")}
            >
              <Pencil />
              {editor.tool === "paint" ? "完成绘制" : "绘制"}
            </button>
          </div>
          <p>
            {interaction
              ? "本机试跑时，玩家靠近后按 E 或点击「交互」按钮。"
              : binding
                ? "有本机绑定时，请在「触发器与坐标」中设置地格。"
                : "拖选多个地格，共用同一条事件链。"}
          </p>
        </div>
      )}
      {bound?.kind === "watch" ? (
        <>
          <CompareFields
            editor={editor}
            value={bound.condition}
            watch
            onChange={(condition) =>
              editor.update({ ...event, binding: { kind: "watch", condition } })
            }
          />
          <p>本机试跑开始时检查一次，此后从不符合变为符合条件时触发。</p>
        </>
      ) : interaction ? (
        <Interaction
          editor={editor}
          scene={home}
          value={bound}
          onChange={(next) => replace(current, next)}
        />
      ) : current && current.type !== "enter_zone" ? (
        <TriggerFields
          key={current.id}
          editor={editor}
          value={current}
          onChange={(next) => replace(next)}
        />
      ) : null}
      <label className="ei-check">
        每次试跑只触发一次
        <input
          type="checkbox"
          checked={event.once ?? true}
          onChange={(e) => editor.update({ ...event, once: e.target.checked })}
        />
      </label>
      {children}
      <details className="ei-details">
        <summary>触发器与坐标 · {triggers.length} / 32</summary>
        <div className="ei-stack">
          {current && (
            <div className="ei-inline">
              <select
                aria-label="编辑触发器"
                ref={target ? reveal : undefined}
                data-ei-issue={(!!target && focusTrigger) || undefined}
                value={current.id}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {triggers.map((item, index) => (
                  <option key={item.id} value={item.id}>
                    {index + 1} ·{" "}
                    {binding && item === manual ? modes[binding.kind] : summary(editor, item)}
                  </option>
                ))}
              </select>
              <IconButton
                label="删除选中触发器"
                disabled={triggers.length <= 1}
                onClick={() =>
                  apply({
                    ...event,
                    triggers: triggers.filter((item) => item !== current),
                    binding: bound ? undefined : binding,
                  })
                }
              >
                <Trash2 />
              </IconButton>
            </div>
          )}
          {current?.type === "enter_zone" && (
            <TriggerFields
              key={current.id}
              editor={editor}
              value={current}
              onChange={(next) => replace(next)}
            />
          )}
          <label className="ei-field">
            添加触发
            <select
              aria-label="添加触发器"
              value=""
              disabled={limit}
              onChange={(e) => changeMode(e.target.value as Mode, true)}
            >
              <option value="" disabled>
                {limit ? "已达 32 个上限" : "＋ 选择触发方式"}
              </option>
              {choices(true)}
            </select>
          </label>
          <p>任一触发器满足即可启动。上方「触发方式」只修改当前选中的一项。</p>
        </div>
      </details>
    </>
  );
}
