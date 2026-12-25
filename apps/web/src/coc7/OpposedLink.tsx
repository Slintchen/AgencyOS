import { useEffect, useMemo, useRef, useState } from "react";
import { post } from "../api";
import { CocError, CocModal } from "./shared";
import { difficultyLabel, fellShort, levelLabel, type Message } from "./types";
import {
  linkAdvice,
  linkAttempt,
  linkCheck,
  linkChoices,
  linkOutcomes,
  type LinkOutcome,
  type LinkRoll,
} from "./opposedLinkRules";
import "./opposedLink.css";

function Side({
  side,
  roll,
  target,
  change,
}: {
  side: string;
  roll: LinkRoll;
  target: string;
  change: (value: string) => void;
}) {
  const check = linkCheck(roll, target);
  return (
    <section className="abyss-opposed-side">
      <b>
        {side} · {roll.name}
      </b>
      <div>
        <strong>{roll.value}</strong>
        {roll.check && ` / ${roll.check.target} · ${difficultyLabel[roll.check.difficulty]}`}
      </div>
      {!roll.check && (
        <label>
          {side}目标值（选填）
          <input
            inputMode="numeric"
            value={target}
            onChange={(e) => change(e.target.value)}
            placeholder="仅 KP 本地参考"
          />
        </label>
      )}
      <span>
        {check
          ? `${levelLabel[check.level] ?? check.level}${fellShort(check) ? "，未达标" : ""}`
          : target
            ? "请输入非负整数或留空"
            : "目标值未知"}
      </span>
    </section>
  );
}

export function OpposedLink({
  first,
  messages,
  scenarioId,
  close,
  published,
}: {
  first: Message;
  messages: Message[];
  scenarioId: string;
  close: () => void;
  published: (message: Message) => void;
}) {
  const [selected, setSelected] = useState<LinkRoll | null>(null);
  const {
    first: a,
    second: b,
    choices,
  } = useMemo(() => linkChoices(first, messages, selected), [first, messages, selected]);
  const [targetA, setTargetA] = useState("");
  const [targetB, setTargetB] = useState("");
  const [outcome, setOutcome] = useState<LinkOutcome | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<ReturnType<typeof linkAttempt> | undefined>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const channel = first.scene
    ? `场景「${first.scene.name}」`
    : first.faction
      ? `阵营「${first.faction}」`
      : "全桌";

  async function publish() {
    if (!a || !b || !outcome || busy) return;
    setBusy(true);
    setError("");
    try {
      attempt.current = linkAttempt(a, b, outcome, note, attempt.current);
      const message = await post<Message>(
        `/coc7/scenarios/${scenarioId}/opposed-links`,
        attempt.current.body,
      );
      if (mounted.current) published(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CocModal
      title="关联对抗"
      close={() => {
        if (!busy) close();
      }}
    >
      <fieldset className="abyss-opposed" disabled={busy}>
        {a ? (
          <>
            <label>
              乙方骰子
              <select
                value={b?.messageId ?? ""}
                disabled={!choices.length}
                onChange={(e) => {
                  setSelected(choices.find((r) => r.messageId === e.target.value) ?? null);
                  setTargetB("");
                  setOutcome("");
                  setNote("");
                  setError("");
                }}
              >
                <option value="">请选择同频道的公开骰</option>
                {choices.map((r) => (
                  <option key={r.messageId} value={r.messageId}>
                    {r.name}（{r.value}） · {new Date(r.createdAt).toLocaleString("zh-CN")}
                  </option>
                ))}
              </select>
            </label>
            {!choices.length && (
              <p className="abyss-muted">
                没有其他可关联的公开技能、属性检定或单枚 1D100。可关闭后读取更早的记录。
              </p>
            )}
            {selected && !b && <CocError error="乙方骰点已变化或记录不可用，请重新选择。" />}
            <div className="abyss-opposed-pair">
              <Side side="甲方" roll={a} target={targetA} change={setTargetA} />
              {b && <Side side="乙方" roll={b} target={targetB} change={setTargetB} />}
            </div>
            {b && (
              <>
                <p role="status" className="abyss-opposed-advice">
                  仅供参考：{linkAdvice(linkCheck(a, targetA), linkCheck(b, targetB))}
                </p>
                <label>
                  KP 裁定
                  <select
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value as LinkOutcome | "")}
                  >
                    <option value="">请选择裁定</option>
                    {Object.entries(linkOutcomes).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  公开说明（选填）
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </>
            )}
            <p className="abyss-muted">
              发布后，双方点数、裁定和说明将在原频道（<b>{channel}</b>
              ）公开。补填的目标值仅在本地比较，不发送。不会重掷或启动战斗。
            </p>
          </>
        ) : (
          <CocError error="甲方骰点已变化或记录不可用，请关闭后重新关联。" />
        )}
        <CocError error={error} />
        <div className="abyss-actions">
          <button type="button" onClick={close}>
            关闭
          </button>
          <button
            type="button"
            className="abyss-primary"
            disabled={!a || !b || !outcome || busy}
            onClick={() => void publish()}
          >
            {busy ? "发布中…" : "发布裁定"}
          </button>
        </div>
      </fieldset>
    </CocModal>
  );
}
