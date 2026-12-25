import { useEffect, useRef, useState } from "react";
import { useAuth } from "../Auth";
import { ApiError, isCurrentSession, post } from "../api";
import { useDraftBusy, useDraftScope, useDraftState } from "../drafts";
import {
  pushAction,
  pushAttempt,
  pushPath,
  pushScope,
  type PushAction,
  type PushAttempt,
  type PushChoice,
} from "./pushRollRules";
import type { Card, Message } from "./types";
import "./pushRoll.css";

export type PushShortcuts = {
  onBackpack?: (cardId: string) => void;
  onResource?: (card: Card) => void;
};

type PushProps = PushShortcuts & {
  message: Message;
  scenarioId: string;
  peer?: { userId: string; role: "player" | "gm" };
  characters: Card[];
  keeper: boolean;
  active: boolean;
  saved: (message?: Message) => void;
};

const statusLabel = {
  pending: "等待 KP 裁定",
  approved: "已批准，等待玩家掷骰",
  rejected: "已驳回",
  rolled: "已掷骰",
};
const choiceLabel = {
  request: "提交申请",
  approve: "批准，交玩家掷",
  delegate: "批准并立即开骰",
  reject: "驳回",
  roll: "掷孤注骰",
};
const bonusLabel = (n: number) =>
  n === 0 ? "无奖惩" : `${n > 0 ? "奖励" : "惩罚"}骰 × ${Math.abs(n)}`;

export function PushRoll({
  message,
  scenarioId,
  keeper,
  active,
  characters,
  peer,
  saved,
  onResource,
  onBackpack,
}: PushProps) {
  const { user, sessionGen } = useAuth();
  const { roll } = message;
  if (!user || !roll || !("value" in roll) || message.retractedAt) return null;
  if (roll.pushed) {
    const card =
      active && keeper && !roll.success && characters.find((c) => c.id === roll.characterId);
    return (
      <section
        className={`abyss-push-roll abyss-push-note${roll.success ? "" : " abyss-push-failed"}`}
      >
        <strong>
          孤注一掷 · {roll.success ? "成功" : "失败"}
          {roll.rolledByKeeper && " · KP 代掷"}
        </strong>
        {!roll.success && <span>失败后果：{roll.consequence || "由 KP 现场裁定"}</span>}
        {card && (onBackpack || onResource) && (
          <>
            <small>
              未自动扣除资源或物品。登记物品损坏会向全桌公告。{peer && "不会带入私聊原因。"}
            </small>
            <div className="abyss-actions">
              {onResource && (
                <button type="button" onClick={() => onResource(card)}>
                  调整资源与理智
                </button>
              )}
              {onBackpack && (
                <button type="button" onClick={() => onBackpack(card.id)}>
                  损坏背包物品
                </button>
              )}
            </div>
          </>
        )}
      </section>
    );
  }
  const request = roll.pushRequest;
  const action = pushAction(message, { userId: user.id, active, keeper, peer }, characters);
  if (!request && !action) return null;
  const path = pushPath(scenarioId, message.id, peer);
  const scope = action && pushScope(sessionGen, user.id, path, action);
  return (
    <section className="abyss-push-roll">
      {request && (
        <div className="abyss-push-note" role="status">
          <strong>孤注一掷 · {statusLabel[request.status]}</strong>
          {request.justification && <span>新做法：{request.justification}</span>}
          {request.rejectionNote && <span>驳回理由：{request.rejectionNote}</span>}
          {request.consequence && <span>失败后果：{request.consequence}</span>}
          {request.status === "approved" && <span>{bonusLabel(request.bonus ?? roll.bonus)}</span>}
        </div>
      )}
      {action && scope && (
        <PushControls
          key={scope}
          scope={scope}
          sessionGen={sessionGen}
          path={path}
          action={action}
          bonus={roll.bonus}
          saved={saved}
          whisper={!!peer}
        />
      )}
    </section>
  );
}

function PushControls({
  scope,
  sessionGen,
  path,
  action,
  bonus,
  saved,
  whisper,
}: {
  scope: string;
  sessionGen: number;
  path: string;
  action: PushAction;
  bonus: number;
  saved: PushProps["saved"];
  whisper: boolean;
}) {
  const draft = useDraftScope(`coc-push:${scope}`);
  const [busy, setBusy] = useDraftBusy(draft);
  // A lost response can be retried even after closing and reopening a private conversation.
  const [pending, setPending] = useDraftState<PushAttempt | null>(draft, "attempt", null);
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<PushChoice>("approve");
  const [note, setNote] = useState("");
  const [modifier, setModifier] = useState(bonus);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const choice = action === "review" ? decision : action === "terminate" ? "reject" : action;

  async function submit() {
    if (busy || done || !isCurrentSession(sessionGen)) return;
    const attempt = pushAttempt(path, choice, note, modifier, pending);
    setPending(attempt);
    setBusy(true);
    setError("");
    try {
      const result = await post<Message>(attempt.path, attempt.body);
      setPending(null);
      if (mounted.current && isCurrentSession(sessionGen)) {
        setDone(true);
        saved(result);
      }
    } catch (e) {
      if (e instanceof ApiError && [400, 401, 403, 404, 413, 422, 429].includes(e.status))
        setPending(null);
      if (mounted.current && isCurrentSession(sessionGen)) {
        setError((e as Error).message);
        saved();
      }
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setDecision("approve");
    setModifier(bonus);
    setNote("");
    setOpen(false);
    setPending(null);
    setError("");
  }

  if (busy)
    return (
      <div className="abyss-push-note" role="status">
        正在提交…
      </div>
    );
  if (done)
    return (
      <button type="button" onClick={() => saved()}>
        已提交，刷新记录
      </button>
    );
  if (pending)
    return (
      <div className="abyss-push-note">
        {error && <span role="alert">{error}</span>}
        <small>请先核对记录。清除本机待确认项不会撤销已生效的操作。</small>
        <div className="abyss-actions">
          <button type="button" onClick={() => void submit()}>
            按原请求重试
          </button>
          <button type="button" onClick={close}>
            已核对，清除待确认项
          </button>
        </div>
      </div>
    );
  if (action === "roll")
    return (
      <>
        {error && (
          <span className="abyss-push-note" role="alert">
            {error}
          </span>
        )}
        <button className="abyss-primary" type="button" onClick={() => void submit()}>
          掷孤注骰
        </button>
      </>
    );
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        {action === "request" ? "申请孤注一掷" : action === "review" ? "裁定孤注" : "终止孤注"}
      </button>
    );
  return (
    <div className="abyss-push-note">
      {action === "review" && (
        <label>
          裁定方式
          <select
            value={choice}
            onChange={(e) => {
              const value = e.target.value as PushChoice;
              if (choice === "reject" || value === "reject") setNote("");
              setDecision(value);
            }}
          >
            {(["approve", "delegate", "reject"] as const).map((key) => (
              <option key={key} value={key}>
                {choiceLabel[key]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {choice === "request" ? "新做法" : choice === "reject" ? "驳回理由" : "失败后果"}（选填）
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {(choice === "approve" || choice === "delegate") && (
        <label>
          奖惩骰
          <select value={modifier} onChange={(e) => setModifier(Number(e.target.value))}>
            {[2, 1, 0, -1, -2].map((n) => (
              <option key={n} value={n}>
                {bonusLabel(n)}
              </option>
            ))}
          </select>
        </label>
      )}
      <small>
        {whisper ? "仅在本次私聊中显示。" : "说明与结果会发到原检定频道。"}
        {choice === "request" && "申请期间不能燃运，孤注骰不能燃运或再次孤注。"}
        {choice === "delegate" && "将立即替玩家掷骰。"}
      </small>
      {error && <span role="alert">{error}</span>}
      <div className="abyss-actions">
        <button type="button" onClick={close}>
          取消
        </button>
        <button className="abyss-primary" type="button" onClick={() => void submit()}>
          {action === "terminate" ? "确认终止" : choiceLabel[choice]}
        </button>
      </div>
    </div>
  );
}
