import * as React from "react";
import type { Seat, Send, Snapshot } from "../model";
import {
  candidates,
  conditions,
  dmCommand,
  type Access,
  type Draft,
  type Operation,
  type RulingRecord,
} from "./model";

type Props = Access & {
  snapshot: Snapshot;
  send: Send;
  busy: boolean;
  edition: string;
  tableId: string;
  moduleId: string;
  refresh: () => Promise<void>;
};

const labels: Record<Operation, string> = {
  hp: "生命值",
  tempHp: "临时生命值",
  addCondition: "添加状态",
  removeCondition: "解除状态",
  initiative: "先攻",
  faction: "本场阵营",
  reinforce: "增援",
  withdraw: "退场",
};

function History({ records }: { records: RulingRecord[] }) {
  const [conflicts, setConflicts] = React.useState(false);
  const shown = records.filter((item) => !conflicts || item.status === "conflict").reverse();
  return (
    <section className="enc-stack" aria-label="主持私有历史">
      <div className="enc-line">
        <strong className="enc-grow">主持私有历史 · 最近 {records.length} 条</strong>
        <label className="enc-line">
          <input
            type="checkbox"
            checked={conflicts}
            onChange={(e) => setConflicts(e.target.checked)}
          />
          只看冲突
        </label>
      </div>
      <ol className="enc-history" tabIndex={0} aria-label="裁定记录，最新在前">
        {!shown.length && <li>{conflicts ? "没有冲突记录。" : "暂无裁定记录。"}</li>}
        {shown.map((entry) => (
          <li key={entry.version}>
            <strong>
              {entry.status === "conflict" ? "冲突 · 请核对桌卡" : "已应用"} · 第 {entry.round} 轮
            </strong>{" "}
            <time dateTime={entry.at}>{new Date(entry.at).toLocaleString("zh-CN")}</time>
            <div>{entry.summary}</div>
            <div>私有理由：{entry.reason}</div>
            <small>
              版本 {entry.version} · 主持 {entry.hostId} · 对象 {entry.target}
            </small>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Decision({
  snapshot: s,
  send,
  busy,
  ruling,
  roster,
  op,
  seat,
}: Props & { op: Operation; seat: Seat }) {
  const fighter = s.fighters.find((item) => item.id === seat.id);
  const info = fighter?.rulingTarget;
  const [draft, setDraft] = React.useState<Draft>({
    reason: "",
    value: "",
    faction: seat.npc ? "敌方" : "冒险者",
    x: "",
    y: "",
  });
  const command = dmCommand(s, { ruling, roster }, op, seat.id, draft);
  const submit = op === "withdraw" ? "确认退场" : op === "reinforce" ? "确认增援" : "确认裁定";
  const summons = s.advanced?.summons?.active.filter((item) => item.summoner === seat.id);
  function field(key: keyof Draft, label: string, length: number, numeric = false) {
    return (
      <label className="enc-faction">
        {label}
        <input
          className="p-input"
          maxLength={length}
          aria-label={label}
          inputMode={numeric ? "numeric" : "text"}
          value={draft[key]}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <div className="enc-tile">
      {fighter && (
        <strong>
          {fighter.name} · {fighter.faction} · 先攻 {fighter.initiative}
          {fighter.id === s.current && (s.pendingTurn ? " · 预选接替" : " · 当前回合")}
        </strong>
      )}
      {info && (
        <small>
          生命 {fighter?.hp ?? "—"}/{info.hpMax} · 临时生命 {info.tempHp} ·{" "}
          {info.conditions.map((item) => conditions[item.kind]).join("、") || "无附加状态"}
        </small>
      )}
      {op === "reinforce" ? (
        <>
          <p>从第 {s.round + 1} 轮起行动和反应。先攻由主持指定，不重掷。</p>
          <div className="enc-grid">
            {field("faction", "增援阵营", 16)}
            {field("value", "增援先攻", 4)}
          </div>
          {s.board ? (
            <p>
              {seat.token && !seat.token.hidden
                ? `使用沙盘位置 (${seat.token.x}, ${seat.token.y})，须与参战者同场且不重叠。`
                : "请先在沙盘放置并公开增援棋子。"}
            </p>
          ) : (
            <>
              <small>独立坐标 0–255，不可重叠。</small>
              <div className="enc-grid">
                {field("x", "增援 X", 3, true)}
                {field("y", "增援 Y", 3, true)}
              </div>
            </>
          )}
        </>
      ) : op === "withdraw" ? (
        <>
          <p>仅退出本场战斗，清理关联法术与临时职业标记，不离桌、不删除棋子。</p>
          {seat.id === s.current && <strong>将预选接替者，恢复战斗后才开启回合。</strong>}
          {!!summons?.length && (
            <strong>
              同时解散召唤物：
              {summons
                .map((item) => s.fighters.find((f) => f.id === item.target)?.name ?? item.target)
                .join("、")}
              。
            </strong>
          )}
        </>
      ) : op === "addCondition" || op === "removeCondition" ? (
        <label className="enc-stack">
          {op === "addCondition" ? "选择状态" : "选择状态行（同名按行号区分）"}
          <select
            className="p-select"
            value={draft.value}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          >
            <option value="">请选择</option>
            {op === "addCondition"
              ? Object.entries(conditions).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))
              : info?.conditions.map(({ id, kind }, i) => (
                  <option key={id} value={id}>
                    {i + 1}. {conditions[kind]} · {id}
                  </option>
                ))}
          </select>
        </label>
      ) : op === "faction" ? (
        <>
          {field("value", "新阵营", 16)}
          <small>同名阵营为友军，只影响本场，不修改角色卡和棋盘阵营。</small>
        </>
      ) : op === "initiative" ? (
        <>
          {field("value", "新先攻", 4)}
          <small>−999 至 999，写入桌卡，下一轮重新排序。</small>
        </>
      ) : (
        <>
          {field("value", `最终${labels[op]}`, 5, true)}
          <small>
            {op === "hp"
              ? "填最终值，不抵扣临时生命；会重置死亡豁免、稳定和击昏。归零将结束专注，部分角色会死亡。"
              : "填最终值而非变化量，0 表示清空。"}
          </small>
        </>
      )}
      <label className="enc-stack">
        私有理由 · 仅主持可见（{draft.reason.length}/240）
        <textarea
          className="p-textarea"
          rows={2}
          aria-label="私有理由"
          maxLength={240}
          value={draft.reason}
          onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
          placeholder="不会发布到全桌记录"
        />
      </label>
      <div className="enc-line">
        <button
          type="button"
          className="p-btn primary"
          disabled={busy || typeof command === "string"}
          onClick={() => typeof command !== "string" && void send(command)}
        >
          {submit}
        </button>
        <small role="status">
          {typeof command === "string"
            ? command
            : `${seat.name} · ${labels[op]} · 卡版本 ${command.cardVersion}`}
        </small>
      </div>
    </div>
  );
}

function Editor(props: Props) {
  const { snapshot: s, busy, ruling, roster } = props;
  const actions = (Object.keys(labels) as Operation[]).filter((op) =>
    op === "withdraw" || op === "reinforce" ? roster : ruling,
  );
  const [op, setOp] = React.useState(actions[0]);
  const [id, setId] = React.useState("");
  const list = candidates(s, props, op);
  const seat = list.find((item) => item.id === id);
  const version =
    op === "withdraw" || op === "reinforce"
      ? seat?.cardVersion
      : s.fighters.find((f) => f.id === id)?.rulingTarget?.cardVersion;
  return (
    <fieldset className="enc-stack" disabled={busy}>
      <div className="enc-grid">
        <label className="enc-stack">
          主持操作
          <select
            className="p-select"
            aria-label="主持操作"
            value={op}
            onChange={(e) => {
              setOp(e.target.value as Operation);
              setId("");
            }}
          >
            {actions.map((action) => (
              <option key={action} value={action}>
                {labels[action]}
              </option>
            ))}
          </select>
        </label>
        <label className="enc-stack">
          裁定对象
          <select
            className="p-select"
            aria-label="裁定对象"
            value={seat?.id ?? ""}
            onChange={(e) => setId(e.target.value)}
          >
            <option value="">请选择</option>
            {list.map((row, i) => (
              <option key={row.id} value={row.id}>
                {i + 1}. {row.name} · {row.npc ? "NPC" : "玩家"} · {row.id.slice(-6)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!list.length && (
        <p>
          {op === "reinforce"
            ? "暂无可用增援，请先安排同版角色入桌。"
            : "尚无可用目标，请同步后核对桌卡。"}
        </p>
      )}
      {seat && (
        <Decision
          {...props}
          key={`${op}:${seat.id}:${version}:${s.version}:${s.boardVersion}`}
          op={op}
          seat={seat}
        />
      )}
    </fieldset>
  );
}

export function DmPanel(props: Props) {
  const { snapshot: s, ruling, roster, busy, send, refresh } = props;
  if (!ruling && !roster) return null;
  const records = s.rulings ?? [];
  if (!s.current && !records.length && !s.rulingPending) return null;
  const next = s.fighters.find((f) => f.id === s.current);
  return (
    <details>
      <summary>
        主持裁定与名单 · 仅主持可见
        {s.rulingPending
          ? " · 待补写"
          : records[records.length - 1]?.status === "conflict"
            ? " · 最近一次有冲突"
            : ""}
      </summary>
      <div className="enc-stack">
        {s.pendingTurn && (
          <strong role="status">
            {s.pendingTurn === "round"
              ? `接替待定 · 恢复后进入第 ${s.round + 1} 轮，按最新先攻重排。`
              : `预选接替：${next?.name ?? "待核对"}，恢复后才开启回合。`}
          </strong>
        )}
        {s.rulingPending ? (
          <div className="enc-tile">
            <p role="alert">
              上次写卡尚未确认，不要重复裁定。补写会保持暂停；若提示版本冲突，请核对重读后的私有历史和桌卡。
            </p>
            {/* The existing endpoint settles pending writes before rejecting a redundant pause. */}
            {s.paused && (
              <button
                type="button"
                className="p-btn"
                disabled={busy}
                onClick={() => void send({ op: "pause", paused: true })}
              >
                补写并复核
              </button>
            )}
          </div>
        ) : (
          s.current &&
          (s.paused ? (
            s.board && s.boardVersion == null ? (
              <p role="alert">沙盘版本缺失，请恢复地图并同步。</p>
            ) : (
              <Editor
                key={`${props.moduleId}:${props.tableId}:${props.edition}:${ruling}:${roster}:${s.current}`}
                {...props}
              />
            )
          ) : (
            <p>请先暂停战斗，再进行裁定或调整名单。</p>
          ))
        )}
        <div className="enc-line">
          <button
            type="button"
            className="p-btn small"
            disabled={busy}
            onClick={() => void refresh()}
          >
            重读裁定记录
          </button>
          <small>若有冲突，请先核对记录与实际桌卡，再决定是否重新裁定。</small>
        </div>
        <History records={records} />
      </div>
    </details>
  );
}
