import { useState } from "react";
import { useEncounter } from "../useEncounter";
import type { Fighter, Send, Snapshot, Turn, TurnCommand } from "../model";
import {
  actionNames,
  areaLabel,
  areaPreview,
  aims,
  canAct,
  confirmationKey,
  costIssue,
  rangeIssue,
  targets,
  times,
  type Action,
} from "./choices";

type Props = {
  snapshot: Snapshot;
  busy: boolean;
  send: Send;
  monsters?: boolean;
  selected?: string;
  onSelect?: (id: string) => void;
};

export function TurnActions(props: Props) {
  const { snapshot } = props;
  const { turn, round } = snapshot;
  const actor = canAct(snapshot);
  if (!turn || !actor) return null;
  return (
    <Picker
      key={JSON.stringify([round, actor.id, turn.cardVersion])}
      {...props}
      turn={turn}
      actor={actor}
    />
  );
}

function Picker({
  snapshot,
  busy,
  send,
  selected,
  onSelect,
  monsters,
  turn,
  actor,
}: Props & { turn: Turn; actor: Fighter }) {
  const [local, setLocal] = useState("");
  const [op, change] = useState<Action>("strike");
  const [spellIndex, pickSpell] = useState("");
  const [slot, setSlot] = useState(0);
  const [talentId, pickTalent] = useState("");
  const [ability, pickAbility] = useState("");
  const abilities =
    monsters && actor.npc && snapshot.mode === "manual" ? (turn.monsterActions ?? []) : [];
  const monster = op === "monster" ? abilities.find((m) => m.id === ability) : undefined;
  const actions: Action[] = ["strike", "cast", "talent"];
  if (abilities.length) actions.push("monster");
  const options = targets(snapshot.fighters, turn);
  const spell = op === "cast" ? turn.spells.find((s) => String(s.index) === spellIndex) : undefined;
  const talent = turn.talents.find((t) => t.id === talentId);
  const self = spell?.target === "self";
  const chosen = self ? actor.id : (selected ?? local);
  const target = options.find((t) => t.id === chosen);
  const preview = spell?.area && target ? areaPreview(spell, target.id, turn, options) : undefined;
  const slotLabel = !spell?.level ? "戏法" : slot ? `${slot} 环位` : "自动法术位";
  let issue = "";
  let summary = "";
  let command: TurnCommand | undefined;
  if (op === "talent") {
    if (!talent) issue = "请选择职业特性";
    else if (!talent.available) issue = "此特性当前不可用";
    else {
      command = { op, talent: talent.id };
      summary = `${actor.name} 使用 ${talent.name}`;
    }
  } else if (op === "cast" && !spell) issue = "请选择法术";
  else if (op === "monster" && !monster) issue = "请选择怪物动作";
  else if (monster && (!monster.available || !turn.action))
    issue = "此动作当前不可用，请检查动作与充能";
  else if (spell?.area && !spell.area.previews.length) issue = "没有可选的范围中心";
  else if (!target) issue = chosen ? "这枚棋子不是可选目标" : "请选择行动目标";
  else {
    issue =
      rangeIssue(actor, target, turn, spell, monster) || (monster ? "" : costIssue(turn, spell));
    if (!issue && spell?.area && !preview) issue = "范围名单已变化，请重新同步";
    command = spell
      ? { op: "cast", target: target.id, spell: spell.index, slot }
      : monster
        ? { op: "monster", ability: monster.id, target: target.id }
        : { op: "strike", target: target.id };
    summary = `${actor.name} · ${spell ? `${spell.name}（${slotLabel}）` : (monster ?? turn.weapon).name} → ${target.label}`;
  }
  return (
    <fieldset className="enc-act" aria-label="回合行动" disabled={busy}>
      <strong>
        {actor.name} · 第 {snapshot.round} 轮
      </strong>
      <small>
        动作{turn.action ? "可用" : "已用"} · 附赠{turn.bonus ? "可用" : "已用"} · 反应
        {turn.reaction ? "可用" : "已用"}
      </small>
      <div className="enc-act-tabs">
        {actions.map((action) => (
          <button
            key={action}
            type="button"
            className="p-btn"
            aria-pressed={op === action}
            onClick={() => change(action)}
          >
            {actionNames[action]}
          </button>
        ))}
      </div>
      {op === "strike" && (
        <span>
          {turn.weapon.name} · 射程 {turn.weapon.range} 尺
          {!turn.action && turn.attack && " · 额外攻击"}
        </span>
      )}
      {op === "monster" && abilities.length > 0 && (
        <>
          <select
            className="p-select"
            aria-label="怪物动作"
            value={monster?.id ?? ""}
            onChange={(e) => pickAbility(e.target.value)}
          >
            <option value="">选择怪物动作</option>
            {abilities.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.range} 尺{!item.available && " · 不可用"}
              </option>
            ))}
          </select>
          {monster && <small>{monster.description}</small>}
        </>
      )}
      {op === "cast" && (
        <>
          <select
            className="p-select"
            aria-label="法术"
            value={spellIndex}
            disabled={!turn.spells.length}
            onChange={(e) => {
              pickSpell(e.target.value);
              setSlot(0);
            }}
          >
            <option value="">{turn.spells.length ? "选择法术" : "没有可选法术"}</option>
            {turn.spells.map((s) => (
              <option value={s.index} key={s.index}>
                {s.name} · {s.level ? `${s.level} 环` : "戏法"} · {times[s.timing]}
              </option>
            ))}
          </select>
          {spell && (
            <>
              <span>
                {spell.name} · {times[spell.timing]} · {aims[spell.target]} · 射程 {spell.range} 尺
                {spell.radius > 0 && ` · ${areaLabel(spell)}`}
                {spell.rounds > 0 && ` · 持续 ${spell.rounds} 轮`}
              </span>
              <small>{spell.description}</small>
              {spell.level > 0 && (
                <select
                  className="p-select"
                  aria-label="法术位"
                  value={slot}
                  onChange={(e) => setSlot(Number(e.target.value))}
                >
                  <option value={0}>自动法术位</option>
                  {Array.from({ length: 10 - spell.level }, (_, i) => i + spell.level).map(
                    (rank) => (
                      <option key={rank} value={rank}>
                        指定 {rank} 环普通位
                      </option>
                    ),
                  )}
                </select>
              )}
            </>
          )}
        </>
      )}
      {op === "talent" ? (
        <>
          <select
            className="p-select"
            aria-label="职业特性"
            value={talentId}
            disabled={!turn.talents.length}
            onChange={(e) => pickTalent(e.target.value)}
          >
            <option value="">{turn.talents.length ? "选择职业特性" : "没有主动特性"}</option>
            {turn.talents.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {!t.available && " · 不可用"}
              </option>
            ))}
          </select>
          {talent && <small>{talent.description}</small>}
        </>
      ) : (
        <select
          className="p-select"
          aria-label="行动目标"
          disabled={self}
          value={target?.id ?? ""}
          onChange={(e) => {
            setLocal(e.target.value);
            onSelect?.(e.target.value);
          }}
        >
          <option value="">{onSelect ? "点选棋子或从列表选择" : "选择行动目标"}</option>
          {options.map((t) => {
            const reason =
              (op === "cast" && !spell) || (op === "monster" && !monster)
                ? ""
                : rangeIssue(actor, t, turn, spell, monster);
            return (
              <option key={t.id} value={t.id} disabled={!!spell?.area && !!reason}>
                {t.label}
                {reason && ` · ${reason}`}
              </option>
            );
          })}
        </select>
      )}
      {preview && (
        <div className="enc-act-area" role="status">
          <span>{preview.affected}</span>
          {preview.warning && <strong role="alert">{preview.warning}</strong>}
        </div>
      )}
      {issue || !command ? (
        <small role="status">{issue}</small>
      ) : busy ? (
        <small role="status">正在同步…</small>
      ) : (
        <Confirm
          key={confirmationKey(snapshot, command, summary) + JSON.stringify([selected, preview])}
          command={command}
          summary={summary}
          send={send}
        />
      )}
      {(turn.passives.length > 0 || turn.effects.length > 0) && (
        <details>
          <summary>
            被动 {turn.passives.length} · 持续效果 {turn.effects.length}
          </summary>
          {turn.passives.map((text, i) => (
            <div key={i}>被动 · {text}</div>
          ))}
          {turn.effects.map((text, i) => (
            <div key={i}>效果 · {text}</div>
          ))}
        </details>
      )}
    </fieldset>
  );
}

function Confirm({
  command,
  summary,
  send,
}: {
  command: TurnCommand;
  summary: string;
  send: Send;
}) {
  const [armed, setArmed] = useState(false);
  return armed ? (
    <div className="enc-act-check" role="group" aria-label="核对行动">
      <strong role="status">{summary}</strong>
      <button type="button" className="p-btn" onClick={() => setArmed(false)}>
        取消
      </button>
      <button
        type="button"
        className="p-btn primary"
        onClick={() => {
          setArmed(false);
          void send(command);
        }}
      >
        确认{actionNames[command.op]}
      </button>
    </div>
  ) : (
    <button type="button" className="p-btn primary" onClick={() => setArmed(true)}>
      核对{actionNames[command.op]}
    </button>
  );
}

type BoardProps = Pick<Props, "selected" | "onSelect" | "monsters"> & {
  path: string;
  boardVersion: number;
};

export function BoardActions({ path, boardVersion, selected, onSelect, monsters }: BoardProps) {
  const { snapshot, busy, send, syncError, actionError, refresh } = useEncounter(
    path,
    boardVersion,
  );
  const [open, setOpen] = useState(false);
  if (!snapshot?.board || !canAct(snapshot)) return null;
  const mismatch = snapshot.boardVersion !== boardVersion;
  const target = snapshot.turn?.targets.find((entry) => entry.id === selected);
  const name = target && snapshot.fighters.find((f) => f.id === target.id)?.name;
  return (
    <div className="enc-act-board" data-open={open}>
      <button
        className="enc-act-toggle"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "收起 ▴" : "行动 ▾"}
      </button>
      {/* On phones, collapse to tap a pawn behind the form. Preserve the chosen spell,
          but unmount the confirmation so reopening always requires another review. */}
      <div className="enc-act-body" hidden={!open}>
        {actionError && <div role="alert">{actionError}</div>}
        {mismatch || syncError ? (
          <div role="status">
            {syncError || "正在核对棋盘位置…"}{" "}
            <button type="button" disabled={busy} onClick={refresh}>
              重新同步
            </button>
          </div>
        ) : (
          <TurnActions {...{ snapshot, send, selected, onSelect, monsters }} busy={busy || !open} />
        )}
      </div>
      {!open && !mismatch && !syncError && name && (
        <span className="enc-act-aim">
          {name} · {target.feet} 尺
        </span>
      )}
    </div>
  );
}
