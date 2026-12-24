import { useEffect, useState } from "react";
import {
  mergeRoster,
  participants,
  position,
  type Cell,
  type Fighter,
  type Mode,
  type Row,
  type Send,
  type Snapshot,
} from "./model";

const modes = { manual: "手动", npc: "NPC 自律" };
const gridNote = "每格 5 尺，坐标 0–255，不可重叠。独立于沙盘，不计算障碍。";

function ModePicker({ value, change }: { value: Mode; change: (mode: Mode) => void }) {
  return (
    <div className="enc-line">
      <label className="enc-line">
        战斗模式
        <select className="p-select" value={value} onChange={(e) => change(e.target.value as Mode)}>
          <option value="manual">手动</option>
          <option value="npc">NPC 自律</option>
        </select>
      </label>
      <small>
        {value === "npc"
          ? "自动连续处理 NPC 移动和主手基础攻击，更新位置与生命值。"
          : "DM 控制 NPC，使用桌卡结算。"}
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
  const rows = mergeRoster(snapshot.roster, previous);
  // Prune departed seats so that a rejoin cannot revive old orders or positions.
  useEffect(() => {
    setPrevious((old) => (old.length ? mergeRoster(snapshot.roster, old) : old));
  }, [snapshot.roster]);
  const fighters = participants(rows);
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
        <ModePicker value={mode} change={setMode} />
        <p>
          由 DM 判定谁受突袭。
          {edition === "2014"
            ? "受突袭者首轮不能移动或行动，首次回合结束前不能反应。"
            : "受突袭者掷先攻时具有劣势。"}
        </p>
        <p>{gridNote} 同名阵营为友军；先攻平局按下列顺序行动。</p>
        {!rows.length && <p>请先让玩家带卡入座，再添加 NPC。</p>}
        <div className="enc-grid enc-scroll">
          {rows.map((row, i) => (
            <div className="enc-tile" key={row.id}>
              <div className="enc-line">
                <label className="enc-line enc-grow">
                  <input
                    type="checkbox"
                    checked={row.selected}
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
              {row.selected && (
                <>
                  <div className="enc-coords">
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
                    <Coordinates name={row.name} cell={row} change={(cell) => update(i, cell)} />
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

export function Battle({ snapshot, host, busy, edition, send }: Controls & { host: boolean }) {
  const { fighters, current, mode, round } = snapshot;
  const actor = fighters.find((f) => f.id === current);
  const skip = edition === "2014" && round === 1 && actor?.surprised;
  return (
    <fieldset className="enc-stack" disabled={busy}>
      {host ? (
        <ModePicker value={mode} change={(mode) => void send({ op: "mode", mode })} />
      ) : (
        <strong>{modes[mode]}</strong>
      )}
      {skip && <p>本回合受突袭，不能移动或行动。DM 点击下一回合跳过。</p>}
      <p>
        回合开始刷新行动、附赠动作与反应。手动攻击、施法、反应和死亡豁免请用桌卡结算；回合外反应由
        DM 裁定。
      </p>
      {host && (
        <div className="enc-line">
          <button type="button" className="p-btn primary" onClick={() => void send({ op: "next" })}>
            下一回合
          </button>
          <button type="button" className="p-btn" onClick={() => void send({ op: "exit" })}>
            离开战斗轮
          </button>
          <small>退战不结束本桌。</small>
        </div>
      )}
      <small>先攻顺序 · {gridNote}</small>
      <div className="enc-grid enc-scroll">
        {fighters.map((f) => (
          <div className="enc-tile" key={f.id} aria-current={current === f.id ? "step" : undefined}>
            <strong>
              {current === f.id && "▶ "}先攻 {f.initiative} · {f.name}
              {f.npc && "（NPC）"}
            </strong>
            <span>
              {f.faction} · ({f.x}, {f.y}){f.hp != null && ` · HP ${f.hp}`}
              {f.surprised && " · 开战受突袭"}
              {f.dead ? " · 死亡" : f.disabled ? " · 无法行动" : ""}
            </span>
            {host && <Relocate key={`${f.x},${f.y}`} fighter={f} fighters={fighters} send={send} />}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
