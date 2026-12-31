import { useId, useRef, useState } from "react";
import { ApiError, post } from "../api";
import { QuickDice } from "../mobile/QuickDice";
import { diceBookKey, diceExpression, reportRoll } from "../mobile/DiceBook";
import { clearDraft, useDraftBusy, useDraftScope, useDraftState } from "../drafts";
import { ChannelNote } from "../platform/scene-chat/ChannelPicker";
import type { Channels } from "../platform/scene-chat/useChannels";
import type { ChannelTo } from "../platform/scene-chat/channels";
import { CocDraftNotice, CocError, CocModal } from "./shared";
import type { Message } from "./types";
/** Retain the exact operation after a lost receipt; a new button must not silently replace it. */
export function usePlayOperation(
  saved: (result: any) => void,
  scope?: string,
  failed?: () => void,
) {
  const own = useId();
  const [busy, setBusy] = useDraftBusy(scope ?? own);
  const [error, setError] = useState(""),
    [uncertain, setUncertain] = useState(false);
  const pending = useRef<{
    path: string;
    body: unknown;
  } | null>(null);
  async function retry() {
    if (!pending.current || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await post(pending.current.path, pending.current.body);
      pending.current = null;
      setUncertain(false);
      saved(result);
    } catch (e) {
      failed?.();
      setError((e as Error).message);
      if (
        e instanceof ApiError &&
        ([400, 401, 403, 404, 413, 422, 429].includes(e.status) || e.code === "SCENE_CHAT_OFF")
      ) {
        pending.current = null;
        setUncertain(false);
      } else setUncertain(true);
    } finally {
      setBusy(false);
    }
  }
  const run = async (path: string, body: unknown) => {
    if (pending.current) {
      setError("已有待确认操作，请先按原请求重试或核对记录。");
      return;
    }
    pending.current = { path, body };
    await retry();
  };
  const notice = (
    <>
      <CocError error={error} />
      {uncertain && (
        <div className="abyss-operation-pending">
          <p>结果尚未确认。先核对记录；重试将保持原操作编号与正文。</p>
          <button disabled={busy} onClick={() => void retry()}>
            按原请求重试
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm("已核对服务器记录？移除此机待确认项不会撤销已经生效的操作。")) {
                pending.current = null;
                setUncertain(false);
                setError("");
              }
            }}
          >
            已核对，清除本机待确认项
          </button>
        </div>
      )}
    </>
  );
  return { run, busy, notice };
}
export function CustomDiceDialog({
  scenarioId,
  mobileUser,
  endpoint,
  channels,
  close,
  saved,
}: {
  scenarioId: string;
  mobileUser?: string;
  endpoint?: string;
  /** The scene channels the roll may go to; none in a whisper. */
  channels?: Channels;
  close: () => void;
  saved: (message: Message) => void;
}) {
  const [refused, setRefused] = useState("");
  const scope = useDraftScope(`coc-dice:${endpoint ?? scenarioId}`);
  const [count, setCount] = useDraftState(scope, "count", 1),
    [sides, setSides] = useDraftState(scope, "sides", 6),
    [purpose, setPurpose] = useDraftState(scope, "purpose", "");
  const book = diceBookKey(endpoint ? undefined : mobileUser, scenarioId, "custom");
  const op = usePlayOperation(
    (m: Message) => {
      // A retry can acknowledge a previous draft. Remember the receipt, never the edited fields.
      const recent = !m.scene && !m.faction && m.visibility !== "keeper" ? book : "";
      const dice = m.roll?.kind === "custom" ? `${m.roll.count}d${m.roll.sides}` : "";
      reportRoll("success", recent, diceExpression(dice, true));
      clearDraft(scope);
      saved(m);
      close();
    },
    scope,
    () => reportRoll("failure"),
  );
  return (
    <CocModal
      title="自定义掷骰"
      close={() => {
        if (!op.busy) close();
      }}
    >
      <form
        className="abyss-form"
        onSubmit={(e) => {
          e.preventDefault();
          let to: ChannelTo | undefined;
          try {
            to = channels?.speakIn();
            setRefused("");
          } catch (error) {
            setRefused((error as Error).message);
            return;
          }
          void op.run(endpoint ?? `/coc7/scenarios/${scenarioId}/dice`, {
            operationId: crypto.randomUUID(),
            ...to,
            count,
            sides,
            purpose: purpose || "自定义掷骰",
          });
        }}
      >
        <CocDraftNotice scope={scope} locked={op.busy} />
        {op.notice}
        <CocError error={refused} />
        {channels && <ChannelNote channels={channels} />}
        <label>
          骰子数量
          <input
            type="number"
            min={1}
            max={100}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
          />
        </label>
        <label>
          每枚面数
          <input
            type="number"
            min={2}
            max={1000}
            value={sides}
            onChange={(e) => setSides(Number(e.target.value))}
          />
        </label>
        {book ? (
          <QuickDice
            scope={book}
            custom
            value={`${count}d${sides}`}
            onChange={(value) => {
              const [nextCount, nextSides] = value.split("d").map(Number);
              setCount(nextCount);
              setSides(nextSides);
            }}
            disabled={op.busy}
          />
        ) : (
          <div className="abyss-actions">
            {[3, 4, 6, 8, 10, 12, 20, 100].map((n) => (
              <button type="button" key={n} onClick={() => setSides(n)}>
                D{n}
              </button>
            ))}
          </div>
        )}
        <label>
          用途
          <input maxLength={500} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        <p>
          {count}D{sides} · 服务端独立生成每枚结果并计算总计。
        </p>
        <button disabled={op.busy} className="abyss-primary">
          掷骰
        </button>
      </form>
    </CocModal>
  );
}
export function LuckDialog({
  scenarioId,
  endpoint,
  message,
  luck,
  close,
  saved,
}: {
  scenarioId: string;
  endpoint?: string;
  message: Message;
  luck: number;
  close: () => void;
  saved: () => void;
}) {
  const r = message.roll as Extract<
    NonNullable<Message["roll"]>,
    {
      value: number;
    }
  >;
  const max = Math.min(luck, r.value - 2),
    [amount, setAmount] = useState(Math.max(1, Math.min(max, r.value - r.target)));
  const op = usePlayOperation(() => {
    saved();
    close();
  });
  return (
    <CocModal title="燃烧幸运" close={close}>
      <form
        className="abyss-form"
        onSubmit={(e) => {
          e.preventDefault();
          void op.run(endpoint ?? `/coc7/scenarios/${scenarioId}/rolls/${message.id}/luck`, {
            operationId: crypto.randomUUID(),
            amount,
          });
        }}
      >
        {op.notice}
        <p>
          {r.characterName} · {r.label}：{r.value}/{r.target} · 可用幸运 {luck}
        </p>
        <label>
          消耗幸运
          <input
            type="number"
            min={1}
            max={max}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
          />
        </label>
        <p>
          调整后 {r.value - amount}/{r.target}；剩余幸运 {luck - amount}。
        </p>
        <p className="abyss-muted">
          一项检定只提交一次燃运；不制造大成功、不改变大失败或故障，不用于理智、幸运及伤害骰。燃运后不获技能成长标记。战斗骰必须在双方确认结算前修改。
        </p>
        <button
          disabled={op.busy || max < 1 || amount < 1 || amount > max}
          className="abyss-primary"
        >
          确认消耗并修改
        </button>
      </form>
    </CocModal>
  );
}
