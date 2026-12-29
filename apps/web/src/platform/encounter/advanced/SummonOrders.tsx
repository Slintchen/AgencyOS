import { useState } from "react";
import { Choice, Note, Review, type Controls } from "./Controls";
import { pausedIssue, releasePreview, summonPreview, type Summons } from "./model";

export function SummonOrders({ data, ...controls }: Controls & { data: Summons }) {
  const { snapshot: s } = controls;
  const [draft, setDraft] = useState({
    target: "",
    summoner: "",
    rounds: "1",
    initiative: "0",
    x: "",
    y: "",
    reason: "",
  });
  const candidates = s.roster.filter((r) => r.npc && data.candidates.includes(r.id));
  const owners = s.fighters.filter((f) => data.summoners.includes(f.id));
  const expired = data.active.filter((row) => row.expired).length;
  const issue =
    pausedIssue(s) || s.boardIssue || (s.fighters.length >= 40 ? "参战人数已达 40 人上限。" : "");
  const fields = { rounds: "持续轮数", initiative: "召唤先攻", x: "召唤 X", y: "召唤 Y" };
  return (
    <details>
      <summary>召唤与退场{expired > 0 && ` · 待处理 ${expired}`}</summary>
      <div className="enc-stack">
        <p>
          暂停时可召唤已入桌、未参战的
          NPC。随召唤者阵营，从下一轮起行动。召唤者退场会同时解散召唤物。
        </p>
        {issue && <strong>{issue}</strong>}
        <strong>在场召唤物 · {data.active.length}</strong>
        {data.active.length > 0 && (
          <div className="enc-grid enc-scroll">
            {data.active.map((row) => (
              <Release key={row.target} row={row} {...controls} />
            ))}
          </div>
        )}
        {!issue &&
          (!candidates.length || !owners.length ? (
            <small>
              {!owners.length
                ? "没有可用的召唤者。"
                : "没有可召唤的 NPC，请先将备用 NPC 带入本桌。"}
            </small>
          ) : (
            <div className="enc-tile">
              <div className="enc-grid">
                <Choice
                  label="召唤者"
                  value={draft.summoner}
                  select={(summoner) => setDraft({ ...draft, summoner })}
                  options={owners.map((f) => ({ id: f.id, name: `${f.name} · ${f.faction}` }))}
                />
                <Choice
                  label="待召唤 NPC"
                  value={draft.target}
                  select={(target) => setDraft({ ...draft, target })}
                  options={candidates.map((r, i) => ({ id: r.id, name: `${i + 1}. ${r.name}` }))}
                />
              </div>
              <small>
                持续 1–100 轮，先攻 −999 至 999。
                {s.board ? "请将棋子放到同一场景的空格并显示。" : "坐标 0–255，不可重叠。"}
              </small>
              <div className="enc-line">
                {(Object.keys(fields) as (keyof typeof fields)[]).map((field) =>
                  s.board && (field === "x" || field === "y") ? null : (
                    <label key={field} className="enc-grow enc-faction">
                      {fields[field]}
                      <input
                        className="p-input"
                        aria-label={fields[field]}
                        inputMode={field === "initiative" ? "text" : "numeric"}
                        maxLength={field === "initiative" ? 4 : 3}
                        value={draft[field]}
                        onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                      />
                    </label>
                  ),
                )}
              </div>
              <Note
                label="召唤原因"
                value={draft.reason}
                change={(reason) => setDraft({ ...draft, reason })}
              />
              <Review {...controls} label="召唤" preview={summonPreview(s, draft)} />
            </div>
          ))}
      </div>
    </details>
  );
}

function Release({ row, ...controls }: Controls & { row: Summons["active"][number] }) {
  const { snapshot: s } = controls;
  const [reason, setReason] = useState("");
  const [dismiss, setDismiss] = useState(false);
  const name = s.fighters.find((f) => f.id === row.target)?.name ?? "召唤物";
  const owner = s.fighters.find((f) => f.id === row.summoner)?.name ?? "已退场";
  return (
    <div className="enc-tile">
      <strong>
        {name} · 召唤者：{owner}
      </strong>
      <small>
        第 {row.firstRound}–{row.lastRound} 轮行动
      </small>
      {row.expired && <p role="alert">{row.expired}，请先解除绑定或解散再恢复战斗。</p>}
      {!pausedIssue(s) && (
        <>
          <label className="enc-stack">
            处理方式
            <select
              className="p-select"
              aria-label={`${name} 处理方式`}
              value={dismiss ? "dismiss" : "keep"}
              onChange={(e) => setDismiss(e.target.value === "dismiss")}
            >
              <option value="keep">解除绑定 · 留场</option>
              <option value="dismiss">解散 · 退场</option>
            </select>
          </label>
          <Note label={`${name} 解除原因`} value={reason} change={setReason} />
          <Review
            {...controls}
            label={dismiss ? "解散" : "解除绑定"}
            preview={releasePreview(s, row.target, dismiss, reason)}
          />
        </>
      )}
    </div>
  );
}
