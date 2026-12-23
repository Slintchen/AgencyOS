import { cellProps } from "../../menu";
import { NumberField, PointFields, SceneField, sceneFor, type Field } from "../inspector/fields";
import {
  actionTitles,
  cellTitles,
  defaultAction,
  effectTitles,
  emotionTitles,
  facingTitles,
  weatherTitles,
} from "../tree";
import type { Action, Editor } from "../types";
import { GroupField, groupsFor, PawnChecklist, PawnField, pawnOptions } from "./groups";
import { PropField } from "./PropField";
import "./actions.css";

type Props<T extends Action = Action> = {
  editor: Editor;
  action: T;
  onChange: (action: Action) => void;
};

function Choice<T extends string>({
  label,
  titles,
  value,
  onChange,
}: Field<T> & {
  label: string;
  titles: Record<T, string>;
}) {
  return (
    <label className="ei-field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {Object.keys(titles).map((key) => (
          <option key={key} value={key}>
            {titles[key as T]}
          </option>
        ))}
      </select>
    </label>
  );
}

function ManageFields({ action, onChange }: Props<Extract<Action, { op: "manage" }>>) {
  const { id, op } = action;
  if (action.remove)
    return (
      <>
        <label className="ev-action-check">
          移出地图
          <input type="checkbox" checked onChange={() => onChange({ op, id })} />
        </label>
        <p role="alert">该步骤会移除运行中的棋子，后续步骤将无法再使用它。工程原图不变。</p>
      </>
    );
  return (
    <>
      <label className="ei-field">
        姿态
        <select
          value={String(action.override)}
          onChange={({ target: { value } }) =>
            onChange({
              ...action,
              override:
                value === "undefined" ? undefined : value === "null" ? null : value === "true",
            })
          }
        >
          <option value="undefined">不变</option>
          <option value="true">倒地</option>
          <option value="false">站立</option>
          <option value="null">跟随角色卡</option>
        </select>
      </label>
      <label className="ev-action-check">
        耗尽本回合移动额度
        <input
          type="checkbox"
          checked={!!action.exhaust}
          onChange={(e) => onChange({ ...action, exhaust: e.target.checked || undefined })}
        />
      </label>
      {action.exhaust && (
        <p>
          本回合玩家不能移动、转向或通过传送点，下回合恢复。不改角色卡。实桌需启用回合模式并由规则模块授权。
        </p>
      )}
      {(
        [
          ["hidden", "可见性", "隐藏", "显示"],
          ["locked", "移动权限", "锁定", "解锁"],
        ] as const
      ).map(([key, label, yes, no]) => (
        <label key={key} className="ei-field">
          {label}
          <select
            value={String(action[key])}
            onChange={({ target: { value } }) =>
              onChange({ ...action, [key]: value === "undefined" ? undefined : value === "true" })
            }
          >
            <option value="undefined">不变</option>
            <option value="true">{yes}</option>
            <option value="false">{no}</option>
          </select>
        </label>
      ))}
      <label className="ei-field">
        阵营
        <input
          maxLength={24}
          placeholder="不变"
          value={action.faction ?? ""}
          onChange={(e) => onChange({ ...action, faction: e.target.value || undefined })}
          onBlur={() => {
            if (action.faction !== action.faction?.trim())
              onChange({ ...action, faction: action.faction?.trim() || undefined });
          }}
        />
      </label>
      {action.controller !== undefined && (
        <>
          <p>本机不分配桌内玩家控制权。</p>
          <button type="button" onClick={() => onChange({ ...action, controller: undefined })}>
            清除控制权设置
          </button>
        </>
      )}
      <label className="ev-action-check">
        移出地图
        <input
          type="checkbox"
          checked={false}
          onChange={() => onChange({ op, id, remove: true })}
        />
      </label>
    </>
  );
}

function CellFields({ editor, action, onChange }: Props<Extract<Action, { op: "cell" }>>) {
  const { op, scene, x, y, kind } = action;
  const tile = action.tile ?? 0;
  return (
    <>
      <label className="ei-field">
        格子操作
        <select
          value={kind}
          onChange={(e) => {
            const next = e.target.value as typeof kind;
            onChange({
              op,
              scene,
              x,
              y,
              kind: next,
              ...(next === "prop" ? { tile: cellProps[0][0] } : {}),
            });
          }}
        >
          {kind === "private" && (
            <option value="private" disabled>
              指定玩家揭示
            </option>
          )}
          {Object.entries(cellTitles).map(
            ([key, label]) =>
              key !== "private" && (
                <option key={key} value={key}>
                  {label}
                </option>
              ),
          )}
        </select>
      </label>
      {kind === "private" && <p role="alert">本机无法选择桌内玩家，请更换格子操作。</p>}
      {kind !== "private" && action.user !== undefined && (
        <button type="button" onClick={() => onChange({ ...action, user: undefined })}>
          清除无效的玩家设置
        </button>
      )}
      {(kind === "wall" || kind === "passage") && <p>只改变视线遮挡，不影响通行。</p>}
      {kind === "light" && (
        <label className="ei-field">
          光源半径
          <span className="ev-action-unit">
            <NumberField
              label="光源半径（格）"
              value={action.range ?? 5}
              min={0}
              max={64}
              onChange={(range) => onChange({ ...action, range })}
            />
            格
          </span>
        </label>
      )}
      {kind === "spawn" && (
        <GroupField
          editor={editor}
          scene={scene}
          value={action.group ?? "入口"}
          onChange={(group) => onChange({ ...action, group })}
        />
      )}
      {kind === "prop" && (
        <PropField
          sheets={editor.sheets}
          value={tile}
          onChange={(tile) => onChange({ ...action, tile })}
        />
      )}
    </>
  );
}

function WeatherFields({ action, onChange }: Props<Extract<Action, { op: "weather" }>>) {
  const flash = action.effect === "flash";
  const label = flash ? "闪光时长" : "演出时长";
  return (
    <>
      <Choice
        label="天气"
        titles={weatherTitles}
        value={action.weather}
        onChange={(weather) => onChange({ ...action, weather })}
      />
      <Choice
        label="演出效果"
        titles={effectTitles}
        value={action.effect}
        onChange={(effect) =>
          onChange({
            ...action,
            effect,
            durationMs: effect === "none" ? undefined : action.durationMs,
          })
        }
      />
      {action.effect !== "none" && (
        <>
          <label className="ei-field">
            {label}
            <span className="ev-action-unit">
              <NumberField
                label={`${label}（毫秒）`}
                value={action.durationMs ?? (flash ? 200 : 650)}
                min={50}
                max={5000}
                onChange={(durationMs) => onChange({ ...action, durationMs })}
              />
              毫秒
            </span>
          </label>
          <p>50–5000 毫秒。若需暂停后续步骤，请添加等待。</p>
        </>
      )}
    </>
  );
}

export function ActionFields(props: Props) {
  const { editor, action, onChange } = props;
  const { project, current } = editor;
  const moveScene = action.op === "move" ? action.scene : undefined;
  const { rooms, duplicates } =
    "id" in action || action.op === "transfer"
      ? pawnOptions(editor, moveScene)
      : { rooms: [], duplicates: false };
  const room = project.rooms.find((r) => r.id === moveScene);
  const pawnRoom =
    action.op === "move" ? rooms.find((r) => r.pawns.some((p) => p.id === action.id)) : undefined;

  function changeType(op: Action["op"]) {
    if (!current) return;
    try {
      onChange(defaultAction(op, current, project));
    } catch (error) {
      editor.notify(error instanceof Error ? error.message : "请先在地图中设置目标");
    }
  }

  function changeScene(scene: string) {
    if (action.op === "transfer") {
      const groups = groupsFor(editor, scene);
      const group = groups.has(action.group)
        ? action.group
        : (groups.keys().next().value ?? action.group);
      onChange({ ...action, scene, group });
    } else if (action.op === "weather") onChange({ ...action, scene });
    else if (action.op === "move" || action.op === "cell") {
      const map = sceneFor(editor, scene);
      if (!map) return;
      const x = Math.min(map.width - 1, Math.max(0, Math.round(action.x)));
      const y = Math.min(map.height - 1, Math.max(0, Math.round(action.y)));
      onChange({ ...action, scene, x, y });
    }
  }

  return (
    <div className="ev-actions">
      <Choice label="动作类型" titles={actionTitles} value={action.op} onChange={changeType} />
      {"id" in action && (
        <PawnField
          rooms={rooms}
          value={action.id}
          onChange={(id) => {
            const target = rooms.find((r) => r.pawns.some((p) => p.id === id));
            if (action.op === "move" && target && target.id !== action.scene) {
              const { x, y } = target.pawns.find((p) => p.id === id)!;
              onChange({ ...action, id, scene: target.id, x, y });
            } else onChange({ ...action, id });
          }}
        />
      )}
      {"scene" in action && (
        <SceneField
          editor={editor}
          value={action.scene}
          onChange={changeScene}
          label={action.op === "transfer" ? "目标场景" : "场景"}
        />
      )}
      {duplicates && (
        <p>
          {action.op === "move"
            ? "棋子编号重复时，优先使用所选场景的棋子。"
            : "棋子编号重复时，仅显示事件所在场景的同编号棋子。"}
        </p>
      )}
      {(action.op === "move" || action.op === "cell") && (
        <PointFields
          editor={editor}
          scene={action.scene}
          free={action.op === "move" && room?.free}
          value={action}
          onChange={({ x, y }) => onChange({ ...action, x, y })}
        />
      )}
      {action.op === "move" && (
        <>
          <label className="ei-field">
            移动速度
            <span className="ev-action-unit">
              <NumberField
                label="移动速度（倍）"
                decimal
                value={action.speed ?? 1}
                min={0.25}
                max={4}
                onChange={(speed) => onChange({ ...action, speed })}
              />
              倍
            </span>
          </label>
          <p>0.25–4 倍。移动完成后自动继续。</p>
          {pawnRoom && pawnRoom.id !== action.scene && (
            <p>移动不能跨场景，请先将棋子传送到此场景。</p>
          )}
        </>
      )}
      {action.op === "face" && (
        <div className="ei-field">
          朝向
          <div className="ev-action-directions" role="group" aria-label="朝向">
            {facingTitles.map((title, facing) => (
              <button
                key={title}
                type="button"
                title={title}
                aria-label={title}
                aria-pressed={action.facing === facing}
                onClick={() => onChange({ ...action, facing })}
              >
                {["↓", "←", "→", "↑"][facing]}
              </button>
            ))}
          </div>
        </div>
      )}
      {action.op === "emotion" && (
        <>
          <Choice
            label="情绪标记"
            value={action.icon}
            titles={emotionTitles}
            onChange={(icon) => onChange({ ...action, icon })}
          />
          <label className="ev-action-check">
            同时跳起
            <input
              type="checkbox"
              checked={!!action.jump}
              onChange={(e) => onChange({ ...action, jump: e.target.checked })}
            />
          </label>
        </>
      )}
      {action.op === "portal" && (
        <p>棋子将通过脚下的入口。请先将它移到门、楼梯或传送点，并确保出口可用。</p>
      )}
      {action.op === "transfer" && (
        <>
          <GroupField
            editor={editor}
            scene={action.scene}
            count={action.ids.length}
            value={action.group}
            onChange={(group) => onChange({ ...action, group })}
          />
          <PawnChecklist
            label="传送棋子"
            empty="请先在事件所在场景中放置棋子。"
            rooms={rooms}
            value={action.ids}
            onChange={(ids) => onChange({ ...action, ids })}
          />
        </>
      )}
      {action.op === "weather" && <WeatherFields {...props} action={action} />}
      {action.op === "cell" && <CellFields {...props} action={action} />}
      {action.op === "manage" && <ManageFields {...props} action={action} />}
    </div>
  );
}
