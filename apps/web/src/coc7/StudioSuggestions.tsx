import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FieldWindow } from "./fieldWindow";
import { api, ApiError, isCurrentSession } from "../api";
import { retryOriginal } from "./formalOpposedRules";
import { conditionNames } from "./Recovery";
import { hintNames } from "./sanityRules";
import { CocError, useCoc } from "./shared";
import { useTableRefresh } from "./tableEvents";
import type { Message } from "./types";
import type { WhisperPeer } from "./WhisperPanel";
import {
  actionable,
  applyRuling,
  kinds,
  privateRoll,
  rollKey,
  rollLabel,
  ruling,
  states,
  type Invite,
  type Queue,
  type Receipt,
  type Request,
  type Row,
} from "./StudioSuggestionsModel";
import "./StudioSuggestions.css";

type Props = { tableId: string; keeper: boolean; session: number; changed: () => void };

export function StudioSuggestions(props: Props) {
  const { session, tableId, keeper } = props;
  if (!isCurrentSession(session)) return null;
  return <Panel key={`${session}:${tableId}:${keeper}`} {...props} />;
}

// Only the player's small invitation projection is read before opening. Keep the mounted
// reader (and any unanswered write) on collapse, but stop refreshing the closed KP queue.
function Panel(props: Props) {
  const [opened, start] = useState(!props.keeper);
  const [open, toggle] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <section className="abyss-panel abyss-suggestions">
      <details
        onToggle={(event) => {
          toggle(event.currentTarget.open);
          if (event.currentTarget.open) start(true);
        }}
      >
        <summary>
          {props.keeper ? "规则建议" : "我的理智邀请"}
          {count > 0 && <b> · {count}</b>}
        </summary>
        {opened && <Reader {...props} open={open} setCount={setCount} />}
      </details>
    </section>
  );
}

function Reader({
  tableId,
  keeper,
  session,
  changed,
  open,
  setCount,
}: Props & { open: boolean; setCount: (count: number) => void }) {
  const base = `/coc7/scenarios/${encodeURIComponent(tableId)}`;
  const path = `${base}/studio/suggestions`;
  const { data, error, refresh, refused, setData } = useCoc<Queue>(path.slice("/coc7".length));
  const [pending, setPending] = useState<Request>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [rolled, setRolled] = useState<Record<string, string>>({});
  const [selected, select] = useState<Row>();
  const active = useRef(false),
    sending = useRef(false),
    wasOpen = useRef(open);
  const live = () => active.current && isCurrentSession(session);
  const rows = keeper ? (data?.suggestions ?? []) : [];
  const invites = keeper ? [] : (data?.invitations ?? []);
  const count = keeper ? rows.filter(actionable).length : invites.length;
  const watch = !keeper || open;
  const tools = useContext(FieldWindow);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => setCount(count), [count, setCount]);
  useEffect(() => {
    if (open && !wasOpen.current) void refresh();
    wasOpen.current = open;
  }, [open, refresh]);
  useTableRefresh(
    watch ? tableId : undefined,
    keeper ? ["room", "scenario", "whispers"] : ["room", "scenario"],
    () => {
      if (watch && !(tools?.ownerDocument ?? document).hidden && !sending.current) void refresh();
    },
    20000,
  );
  useEffect(() => {
    if (refused) {
      select(undefined);
      setRolled({});
      setNotice("");
      setPending(undefined);
      setFailure("");
    }
  }, [refused]);

  async function send(input: Request | Invite) {
    if (!live() || sending.current || (pending && input !== pending)) return;
    sending.current = true;
    setBusy(true);
    setFailure("");
    setNotice("");
    let request = "body" in input ? input : undefined;
    try {
      if (!("body" in input)) {
        // Never guess a private recipient and never fall back to the table channel.
        const peers = await api<WhisperPeer[]>(`${base}/whispers/peers`, { cache: "no-store" });
        if (!live()) return;
        const hosts = peers.filter((peer) => peer.role === "gm");
        if (hosts.length !== 1) throw Error("无法确认 KP，请改用「理智与疯狂」面板私发。");
        const latest = await refresh();
        if (!live()) return;
        if (
          !latest?.invitations.some((i) => i.id === input.id && i.characterId === input.characterId)
        )
          throw Error("无法核实当前邀请，请重读。");
        request = privateRoll(base, input, hosts[0].userId);
      }
      if (!request || keeper === !!request.whisper) return;
      const { path: destination, body, id } = request;
      const response = await api<Receipt | Message>(destination, { method: "POST", body });
      if (!live()) return;
      if (request.whisper && "roll" in response && response.roll?.kind === "sanity") {
        const { value, target, success } = response.roll;
        const result = `已私发 KP：${value}/${target} · ${success ? "成功" : "失败"}，等待裁定。`;
        setRolled((last) => ({ ...last, [id]: result }));
      } else if (!request.whisper && "state" in response && states[response.state]) {
        const { state, slot, actualLoss, hint } = response;
        setNotice(
          [
            states[state],
            slot !== undefined && `背包第 ${slot + 1} 格`,
            actualLoss !== undefined && `实扣 ${actualLoss} SAN`,
            hint && hintNames[hint],
          ]
            .filter(Boolean)
            .join(" · "),
        );
      } else throw Error("未收到可核实的回执。");
      setPending(undefined);
      select(undefined);
      changed();
    } catch (e) {
      if (!live()) return;
      const retry =
        request &&
        (!(e instanceof ApiError) ||
          retryOriginal(e.status, e.code) ||
          e.code === "COC_BUSY" ||
          e.status === 429);
      setPending(retry ? request : undefined);
      setFailure((e as Error).message);
      if (!retry) select(undefined);
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        setData(null);
        setRolled({});
      }
    } finally {
      if (live()) {
        await refresh();
        if (live()) {
          sending.current = false;
          setBusy(false);
        }
      }
    }
  }

  if (!isCurrentSession(session)) return null;
  const current = rows.find((row) => row.id === selected?.id);
  const stale =
    selected &&
    (!current ||
      current.version !== selected.version ||
      current.state !== selected.state ||
      current.characterId !== selected.characterId);
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void refresh()}>
        刷新列表
      </button>
      <CocError error={error} />
      <CocError error={failure} />
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">正在核对回执…</p>}
      {!data && !error && <p>正在读取…</p>}
      {pending && !refused && (
        <div className="abyss-suggestion-review">
          <p>回执未确认：{pending.label}。请先核对记录，重试不会改变原请求。</p>
          <button type="button" disabled={busy} onClick={() => void send(pending)}>
            同号重试
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPending(undefined);
              setFailure("");
              select(undefined);
              void refresh();
            }}
          >
            已核对，清除提醒
          </button>
        </div>
      )}
      {data && open && !pending && !error && (
        <fieldset disabled={busy}>
          {keeper ? (
            selected ? (
              stale || !current ? (
                <>
                  <p role="alert">目标或卡片有变化，原裁定已停用。</p>
                  <button
                    type="button"
                    onClick={() => {
                      select(undefined);
                      void refresh();
                    }}
                  >
                    重读并重新核对
                  </button>
                </>
              ) : (
                <Editor row={current} path={path} send={send} later={() => select(undefined)} />
              )
            ) : (
              <>
                {!count && <p>暂无待裁定的建议。</p>}
                {rows.filter(actionable).map((row) => (
                  <article key={row.id}>
                    <Heading row={row} />
                    <button
                      type="button"
                      onClick={() => {
                        select(row);
                        setFailure("");
                        setNotice("");
                      }}
                    >
                      核对建议
                    </button>
                  </article>
                ))}
                {rows.length > count && (
                  <details>
                    <summary>已处理 · {rows.length - count}</summary>
                    {rows
                      .filter((r) => !actionable(r))
                      .map((row) => (
                        <article key={row.id}>
                          <Heading row={row} />
                        </article>
                      ))}
                  </details>
                )}
              </>
            )
          ) : (
            <>
              {!count && <p>暂无理智邀请。</p>}
              {invites.map((invite) => (
                <article key={invite.id}>
                  <LossNotes row={invite} />
                  <p>邀请和投骰均不扣点，由 KP 另行裁定。已有原骰请告知 KP，无需重投。</p>
                  {rolled[invite.id] ? (
                    <p role="status">{rolled[invite.id]}</p>
                  ) : (
                    <button type="button" onClick={() => void send(invite)}>
                      投理智骰 · 仅私发 KP
                    </button>
                  )}
                </article>
              ))}
            </>
          )}
        </fieldset>
      )}
    </>
  );
}

function Heading({ row }: { row: Row }) {
  return (
    <>
      <strong>
        {kinds[row.kind]} · {row.characterName || "目标未确认"}
      </strong>
      <p>{row.origin}</p>
      <small>
        {states[row.state]} · {new Date(row.triggeredAt).toLocaleString()}
      </small>
    </>
  );
}

function LossNotes({ row }: { row: Partial<Invite> }) {
  return (
    <p>
      {row.source} · 成功损失 {row.success} / 失败损失 {row.failure}
    </p>
  );
}

function Editor({
  row,
  path,
  send,
  later,
}: {
  row: Row;
  path: string;
  send: (request: Request) => void;
  later: () => void;
}) {
  const [review, setReview] = useState<Request>();
  const [error, setError] = useState("");
  const known = row.version !== undefined && !!row.characterId;
  const invite = row.kind === "sanity" && row.state === "pending";
  const waiting = row.kind === "sanity" && !row.rolls?.length;
  const full = row.kind === "item" && row.freeSlots === 0;
  return (
    <article>
      <Heading row={row} />
      {row.kind === "sanity" && <LossNotes row={row} />}
      {row.kind === "item" && (
        <p>
          建议发放「{row.name}」× {row.quantity}
        </p>
      )}
      {row.kind === "status" && row.condition && (
        <p>
          建议：{conditionNames[row.condition]}、{row.major ? "重伤" : "无重伤"}
        </p>
      )}
      <fieldset disabled={!!review}>
        {!known ? (
          <p>无法确认有效目标，仅可忽略或口头裁定，不会发给全桌。</p>
        ) : invite ? (
          <button
            type="button"
            onClick={() =>
              setReview(ruling(path, row, "邀请理智检定（不扣点）", { action: "invite" }))
            }
          >
            邀请检定
          </button>
        ) : waiting ? (
          <p>暂无可关联的理智原骰，投骰后请刷新。</p>
        ) : full ? (
          <p>背包已满，物品仍待处理。请腾出空槽后刷新。</p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setError("");
              try {
                setReview(
                  applyRuling(path, row, new FormData(event.currentTarget), conditionNames),
                );
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            {row.kind === "item" ? (
              <>
                <p>当前空槽：{row.freeSlots ?? "待核对"}</p>
                <label>
                  物品名称
                  <input name="name" defaultValue={row.name} required maxLength={100} />
                </label>
                <label>
                  数量
                  <input
                    type="number"
                    name="quantity"
                    defaultValue={row.quantity}
                    required
                    min={1}
                    max={99999}
                  />
                </label>
              </>
            ) : row.kind === "status" ? (
              <>
                <p>
                  当前：{row.currentCondition && conditionNames[row.currentCondition]}、
                  {row.currentMajor ? "重伤" : "无重伤"}。仅改角色卡，不改沙盘姿态或
                  HP；战斗中请稍后处理。
                </p>
                <label>
                  裁定状态
                  <select name="condition" defaultValue={row.condition} required>
                    {Object.entries(conditionNames).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <input type="checkbox" name="major" defaultChecked={row.major} />
                  重伤
                </label>
              </>
            ) : (
              <>
                <p>当前 SAN：{row.san}。只关联已经投出的原骰，不重投。</p>
                <label>
                  理智原骰
                  <select name="roll" required defaultValue="">
                    <option value="">选择本次检定</option>
                    {row.rolls?.map((roll) => (
                      <option key={rollKey(roll)} value={rollKey(roll)}>
                        {rollLabel(roll)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  实际损失
                  <input type="number" name="actualLoss" required min={0} max={999} />
                </label>
                <label>
                  恐怖源代号（选填）
                  <input name="sourceKey" maxLength={64} />
                </label>
              </>
            )}
            <label>
              裁定原因（私发目标）
              <textarea name="reason" required maxLength={500} rows={2} />
            </label>
            <CocError error={error} />
            <button type="submit">核对裁定</button>
          </form>
        )}
        <button
          type="button"
          onClick={() => setReview(ruling(path, row, "忽略这条建议，不改卡", { action: "ignore" }))}
        >
          忽略
        </button>
      </fieldset>
      {review && (
        <div className="abyss-suggestion-review">
          <p>{review.label}</p>
          <button type="button" onClick={() => send(review)}>
            确认提交
          </button>
          <button type="button" onClick={() => setReview(undefined)}>
            返回调整
          </button>
        </div>
      )}
      <button type="button" onClick={later}>
        稍后处理
      </button>
    </article>
  );
}
