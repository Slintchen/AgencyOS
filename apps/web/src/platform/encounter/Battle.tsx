import { useEffect, useState } from "react";
import { dndCellFeet, dndDistanceFeet } from "../tactical-map/boardDistance";
import {
  mergeRoster,
  onBoard,
  participants,
  position,
  type Cell,
  type Fighter,
  type Mode,
  type Row,
  type Send,
  type Snapshot,
} from "./model";

const modes = { manual: "手动", npc: "半自动 · NPC 自律" };
const gridNote = `每格 ${dndCellFeet} 尺，坐标 0–255，不可重叠。独立于沙盘，不计算障碍。`;
const boardNote = `已绑定沙盘 · 在棋盘上移动棋子。每格 ${dndCellFeet} 尺，斜走也算一格，不计障碍。`;

function ModePicker({
  value,
  board,
  change,
}: {
  value: Mode;
  board?: boolean;
  change: (mode: Mode) => void;
}) {
  return (
    <div className="enc-line">
      <label className="enc-line">
        战斗模式
        <select className="p-select" value={value} onChange={(e) => change(e.target.value as Mode)}>
          <option value="manual">{modes.manual}</option>
          <option value="npc">{modes.npc}</option>
        </select>
      </label>
      <small>
        {value === "manual"
          ? "DM 控制 NPC，使用桌卡结算。"
          : board
            ? "NPC 自动进行主手基础攻击并更新生命值，不自动走棋。超出射程时暂停，DM 移动棋子后恢复。"
            : "自动连续处理 NPC 移动和主手基础攻击，更新位置与生命值。"}
      </small>
    </div>
  );
}

function Coordinates({
  name,
  cell,
  change,
}: {
  name: string;
  cell: Cell;
  change: (cell: Cell) => void;
}) {
  return (["x", "y"] as const).map((axis) => (
    <label key={axis}>
      {axis.toUpperCase()}
      <input
        className="p-input"
        inputMode="numeric"
        maxLength={3}
        aria-label={`${name} ${axis.toUpperCase()}`}
        value={cell[axis]}
        onChange={(e) => change({ x: cell.x, y: cell.y, [axis]: e.target.value })}
      />
    </label>
  ));
}

type Controls = { snapshot: Snapshot; send: Send; busy: boolean; edition: string };

export function Setup({ snapshot, send, busy, edition }: Controls) {
  const [mode, setMode] = useState(snapshot.mode);
  const [previous, setPrevious] = useState<Row[]>([]);
  const { board, roster } = snapshot;
  const rows = mergeRoster(roster, previous, board);
  const scenes = Array.from(new Set(roster.flatMap((s) => (s.token ? [s.token.scene] : []))));
  // Prune departed seats so that a rejoin cannot revive old orders or positions.
  useEffect(() => {
    setPrevious((old) => (old.length ? mergeRoster(roster, old, board) : old));
  }, [roster, board]);
  const fighters = participants(rows, board);
  function move(from: number, to: number) {
    const updated = [...rows];
    updated.splice(to, 0, ...updated.splice(from, 1));
    setPrevious(updated);
  }
  function update(index: number, patch: Partial<Row>) {
    setPrevious(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <details>
      <summary>
        准备战斗 · 参战 {rows.filter((r) => r.selected).length}/{rows.length}
      </summary>
      <fieldset disabled={busy} className="enc-stack">
        <ModePicker value={mode} board={board} change={setMode} />
        <p>
          由 DM 判定谁受突袭。
          {edition === "2014"
            ? "受突袭者首轮不能移动或行动，首次回合结束前不能反应。"
            : "受突袭者掷先攻时具有劣势。"}
        </p>
        <p>
          {board ? "按沙盘位置开战。请选择同一场景内已显示、未重叠的棋子。" : gridNote}{" "}
          同名阵营为友军；先攻平局按下列顺序行动。
        </p>
        {!rows.length && <p>请先让玩家带卡入座，再添加 NPC。</p>}
        <div className="enc-grid enc-scroll">
          {rows.map((row, i) => (
            <div className="enc-tile" key={row.id}>
              <div className="enc-line">
                <label className="enc-line enc-grow">
                  <input
                    type="checkbox"
                    checked={row.selected}
                    disabled={board && !onBoard(row) && !row.selected}
                    onChange={(e) => update(i, { selected: e.target.checked })}
                  />
                  {i + 1}. {row.name} · {row.npc ? "NPC" : "玩家"}
                </label>
                {([-1, 1] as const).map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    className="p-btn small"
                    aria-label={`${delta < 0 ? "上移" : "下移"}${row.name}`}
                    disabled={!rows[i + delta]}
                    onClick={() => move(i, i + delta)}
                  >
                    {delta < 0 ? "↑" : "↓"}
                  </button>
                ))}
              </div>
              {board && (
                <small>
                  {!row.token
                    ? "尚未落子"
                    : row.token.hidden
                      ? "棋子已隐藏"
                      : `场景 ${scenes.indexOf(row.token.scene) + 1} · (${row.token.x}, ${row.token.y})`}
                </small>
              )}
              {row.selected && (
                <>
                  <div className={board ? "enc-faction" : "enc-coords"}>
                    <label>
                      阵营
                      <input
                        className="p-input"
                        maxLength={16}
                        aria-label={`${row.name} 阵营`}
                        value={row.faction}
                        onChange={(e) => update(i, { faction: e.target.value })}
                      />
                    </label>
                    {!board && (
                      <Coordinates name={row.name} cell={row} change={(cell) => update(i, cell)} />
                    )}
                  </div>
                  <label className="enc-line">
                    <input
                      type="checkbox"
                      checked={row.surprised}
                      aria-label={`${row.name} 受突袭`}
                      onChange={(e) => update(i, { surprised: e.target.checked })}
                    />
                    受突袭
                  </label>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="enc-line">
          <button
            type="button"
            className="p-btn primary"
            disabled={typeof fighters === "string"}
            onClick={() =>
              typeof fighters !== "string" && void send({ op: "start", mode, fighters })
            }
          >
            掷先攻并进入战斗
          </button>
          {typeof fighters === "string" && <small>{fighters}</small>}
        </div>
      </fieldset>
    </details>
  );
}

function Relocate({
  fighter,
  fighters,
  send,
}: {
  fighter: Fighter;
  fighters: Fighter[];
  send: Send;
}) {
  const [cell, setCell] = useState({ x: String(fighter.x), y: String(fighter.y) });
  const point = position(
    cell,
    fighters.filter((f) => f.id !== fighter.id),
  );
  return (
    <details>
      <summary>调整位置</summary>
      <div className="enc-coords">
        <button
          className="p-btn small"
          type="button"
          disabled={typeof point === "string" || (point.x === fighter.x && point.y === fighter.y)}
          onClick={() =>
            typeof point !== "string" && void send({ op: "position", id: fighter.id, ...point })
          }
        >
          移位
        </button>
        <Coordinates name={fighter.name} cell={cell} change={setCell} />
      </div>
      {typeof point === "string" && <small>{point}</small>}
    </details>
  );
}

function located(fighter: Fighter): fighter is Fighter & { x: number; y: number } {
  return fighter.x != null && fighter.y != null;
}

function TurnControls({ snapshot, send }: Pick<Controls, "snapshot" | "send">) {
  const { paused, boardIssue, mode } = snapshot;
  return (
    <div className="enc-line">
      {paused ? (
        <>
          <button
            type="button"
            className="p-btn primary"
            disabled={!!boardIssue}
            onClick={() => void send({ op: "pause", paused: false })}
          >
            恢复战斗
          </button>
          {mode === "npc" && (
            <button
              type="button"
              className="p-btn"
              disabled={!!boardIssue}
              onClick={() => void send({ op: "pause", paused: false, mode: "manual" })}
            >
              切手动并恢复
            </button>
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            className="p-btn primary"
            disabled={!!boardIssue}
            onClick={() => void send({ op: "next" })}
          >
            下一回合
          </button>
          {paused === false && (
            <button
              type="button"
              className="p-btn"
              onClick={() => void send({ op: "pause", paused: true })}
            >
              暂停战斗
            </button>
          )}
        </>
      )}
      <button type="button" className="p-btn" onClick={() => void send({ op: "exit" })}>
        离开战斗轮
      </button>
      <small>退战不结束本桌。</small>
    </div>
  );
}

export function Battle({ snapshot, host, busy, edition, send }: Controls & { host: boolean }) {
  const { fighters, current, mode, round, board, paused, boardIssue } = snapshot;
  const actor = fighters.find((f) => f.id === current);
  const skip = edition === "2014" && round === 1 && actor?.surprised;
  const origin = host && board && !boardIssue && actor && located(actor) ? actor : undefined;
  return (
    <fieldset className="enc-stack" disabled={busy}>
      {host && !paused && !boardIssue ? (
        <ModePicker value={mode} board={board} change={(mode) => void send({ op: "mode", mode })} />
      ) : (
        <strong>{modes[mode]}</strong>
      )}
      {host && boardIssue && <p role="alert">{boardIssue}</p>}
      {paused && (
        <p role="status">
          战斗已暂停 ·{" "}
          {snapshot.pendingTurn === "round"
            ? "恢复后进入下一轮"
            : snapshot.pendingTurn
              ? "恢复后开启接替者的回合"
              : "保留当前回合"}
          ，仍可宣言。
          {host &&
            mode === "npc" &&
            actor?.npc &&
            "恢复后 NPC 会继续自动行动；如需自行裁定，请切手动并恢复。"}
        </p>
      )}
      {skip && (
        <p>本回合受突袭，不能移动或行动。{!paused && !boardIssue && "DM 点击下一回合跳过。"}</p>
      )}
      <p>
        回合开始刷新行动、附赠动作与反应。
        {snapshot.turn ? "已自动结算的动作请勿在桌卡重复执行。" : ""}
        未自动处理的动作和死亡豁免请用桌卡结算，回合外反应由 DM 裁定。
      </p>
      {host && <TurnControls snapshot={snapshot} send={send} />}
      <small>
        先攻顺序 · {board ? boardNote : gridNote}
        {origin && ` 以 ${origin.name} 为测距起点。`}
      </small>
      <div className="enc-grid enc-scroll">
        {fighters.map((f) => (
          <div className="enc-tile" key={f.id} aria-current={current === f.id ? "step" : undefined}>
            <strong>
              {current === f.id && (snapshot.pendingTurn ? "预选 · " : "▶ ")}先攻 {f.initiative} ·{" "}
              {f.name}
              {f.npc && "（NPC）"}
              {f.firstRound != null && f.firstRound > round && ` · 等待第 ${f.firstRound} 轮`}
            </strong>
            <span>
              {f.faction}
              {(!board || host) && located(f) && ` · (${f.x}, ${f.y})`}
              {origin &&
                origin.id !== f.id &&
                located(f) &&
                ` · 相距 ${dndDistanceFeet(origin, f)} 尺`}
              {f.hp != null && ` · HP ${f.hp}`}
              {f.surprised && " · 开战受突袭"}
              {f.dead ? " · 死亡" : f.disabled ? " · 无法行动" : ""}
            </span>
            {host && !board && located(f) && (
              <Relocate key={`${f.x},${f.y}`} fighter={f} fighters={fighters} send={send} />
            )}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
