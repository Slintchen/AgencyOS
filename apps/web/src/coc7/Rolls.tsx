import { useEffect, useState } from "react";
import { SceneNote } from "../platform/scene-chat/SceneChannels";
import type { SceneChannels } from "../platform/scene-chat/useSceneChannels";
import type { FormEvent } from "react";
import { Dices } from "lucide-react";
import { post } from "../api";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "../drafts";
import { CocDraftNotice, CocError, CocModal } from "./shared";
import type { Card, Catalog, Message } from "./types";

export function RollResult({ message, animate }: { message: Message; animate: boolean }) {
  const r = message.roll!;
  if (r.kind === "custom")
    return r.terms ? (
      <FreeDiceResult roll={r} terms={r.terms} />
    ) : (
      <CustomRollResult roll={r} animate={animate} />
    );
  if (r.kind === "damage")
    return (
      <div className="abyss-roll">
        <small>
          {r.characterName} / {r.label} · 伤害
        </small>
        <p>{r.purpose}</p>
        <div className="abyss-roll-display">
          <strong>{r.total}</strong>
          <span>{r.expression}</span>
        </div>
        <footer>
          {r.details.map((t, i) => (
            <span key={i}>
              {t.term}
              {t.dice.length ? " [" + t.dice.join(",") + "]" : ""}{" "}
            </span>
          ))}
        </footer>
      </div>
    );
  return (
    <>
      <PercentileRollResult roll={r} animate={animate} />
      {r.luck && (
        <p className="abyss-muted">
          燃运 −{r.luck.amount} · 原始骰 {r.luck.originalValue} → {r.value} · 不获成长标记
        </p>
      )}
      {r.malfunction && <p className="abyss-error">火器故障，不能通过燃运改变。</p>}
    </>
  );
}
function CustomRollResult({
  roll: r,
  animate,
}: {
  roll: Extract<NonNullable<Message["roll"]>, { kind: "custom" }>;
  animate: boolean;
}) {
  const [shown, setShown] = useState(animate ? 0 : r.results.length);
  useEffect(() => {
    if (!animate) {
      setShown(r.results.length);
      return;
    }
    setShown(0);
    const timer = setInterval(
      () =>
        setShown((v) => {
          if (v >= r.results.length) {
            clearInterval(timer);
            return v;
          }
          return v + 1;
        }),
      150,
    );
    return () => clearInterval(timer);
  }, [animate, r.results.length]);
  return (
    <div className="abyss-roll">
      <small>自定义骰 · {r.expression}</small>
      <ol className="abyss-custom-dice">
        {r.results.map((n, i) => (
          <li key={i} className={i < shown ? "revealed" : ""}>
            <small>第 {i + 1} 枚</small>
            <strong>{i < shown ? n : "?"}</strong>
          </li>
        ))}
      </ol>
      <p>
        总计：<b>{shown === r.results.length ? r.total : "…"}</b>
      </p>
    </div>
  );
}
// Dice that do not count (dropped by kh/kl) stay dimmed.
function FreeDiceResult({
  roll: r,
  terms,
}: {
  roll: Extract<NonNullable<Message["roll"]>, { kind: "custom" }>;
  terms: NonNullable<Extract<NonNullable<Message["roll"]>, { kind: "custom" }>["terms"]>;
}) {
  return (
    <div className="abyss-roll">
      <small>自由掷骰 · {r.expression}</small>
      <ol className="abyss-custom-dice">
        {terms.flatMap((t, ti) =>
          t.faces.map((n, i) => (
            <li
              key={`${ti}-${i}`}
              className={t.kept[i] ? "revealed" : ""}
              title={t.kept[i] ? undefined : "未计入"}
            >
              <small>
                {t.sign < 0 ? "−" : ""}D{t.sides}
              </small>
              <strong>{n}</strong>
            </li>
          )),
        )}
      </ol>
      <p>
        {r.modifier ? `常数 ${r.modifier > 0 ? "+" : ""}${r.modifier} · ` : ""}总计：
        <b>{r.total}</b>
      </p>
    </div>
  );
}
function PercentileRollResult({
  roll: r,
  animate,
}: {
  roll: Extract<NonNullable<Message["roll"]>, { value: number }>;
  animate: boolean;
}) {
  const [display, setDisplay] = useState(animate ? "??" : String(r.value).padStart(2, "0"));
  const [done, setDone] = useState(!animate);
  useEffect(() => {
    if (!animate) {
      setDisplay(String(r.value).padStart(2, "0"));
      setDone(true);
      return;
    }
    let i = 0;
    const timer = setInterval(() => {
      i++;
      if (i >= 12) {
        clearInterval(timer);
        setDisplay(String(r.value).padStart(2, "0"));
        setDone(true);
      } else setDisplay(String(Math.floor(Math.random() * 100)).padStart(2, "0"));
    }, 85);
    return () => clearInterval(timer);
  }, [animate, r.value]);
  return (
    <div
      className={`abyss-roll ${done ? `${r.success ? "success" : "failure"} ${r.level}` : "rolling"}`}
    >
      <small>
        {r.characterName} / {r.label}
      </small>
      <p>{r.purpose}</p>
      <div className="abyss-roll-display">
        <strong>{display}</strong>
        <span>
          / {r.target}
          <small>{{ regular: "通常", hard: "困难", extreme: "极难" }[r.difficulty]}</small>
        </span>
        <b>
          {done
            ? ({
                critical: "大成功",
                extreme: "极难成功",
                hard: "困难成功",
                regular: "成功",
                failure: "失败",
                fumble: "大失败",
              }[r.level] ?? r.level)
            : "命运揭晓中…"}
        </b>
      </div>
      {done &&
        r.difficulty !== "regular" &&
        !r.success &&
        r.level !== "failure" &&
        r.level !== "fumble" && <p className="abyss-muted">未达到本次要求的成功等级</p>}
      <footer>
        十位 {r.tens.map((t) => String(t * 10).padStart(2, "0")).join(" / ")} · 个位 {r.units}
        {r.bonus !== 0 &&
          ` · ${r.bonus > 0 ? "奖励" : "惩罚"} ${Math.abs(r.bonus)} 枚 · 候选 ${r.candidates.join(" / ")}`}
      </footer>
    </div>
  );
}
const rollDraft = (endpoint: string) => `coc-roll:${endpoint}`;
export function RollForm({
  characters,
  catalog,
  endpoint,
  channels,
  rolled,
}: {
  characters: Card[];
  catalog: Catalog;
  endpoint: string;
  /** The scene channels the roll may go to; none in a whisper. */
  channels?: SceneChannels;
  rolled: (m: Message) => void;
}) {
  const scope = useDraftScope(rollDraft(endpoint));
  const [chosenId, setCharacterId] = useDraftState(scope, "characterId", characters[0].id),
    [kind, setKind] = useDraftState(scope, "kind", "skill"),
    [key, setKey] = useDraftState(scope, "key", "right-34"),
    [difficulty, setDifficulty] = useDraftState(scope, "difficulty", "regular"),
    [bonus, setBonus] = useDraftState(scope, "bonus", 0),
    [purpose, setPurpose] = useDraftState(scope, "purpose", ""),
    [busy, setBusy] = useDraftBusy(scope),
    [error, setError] = useState("");
  // The drafted investigator may have left the scenario since.
  const c = characters.find((c) => c.id === chosenId) ?? characters[0];
  const characterId = c.id;
  const target =
    kind === "attribute"
      ? c.stats[key]
      : kind === "skill"
        ? c.skills.find((s) => s.id === key)?.value
        : kind === "sanity"
          ? c.resources.san
          : c.resources.luck;
  const special = kind === "sanity" || kind === "luck";
  const attempt = useDraftRef<{
    signature: string;
    body: Record<string, unknown>;
  } | null>(scope, "attempt", null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    let scene: string | undefined;
    try {
      scene = channels?.speakIn();
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy(true);
    setError("");
    const fields = {
      ...(scene ? { scene } : {}),
      characterId,
      kind,
      key,
      difficulty: special ? "regular" : difficulty,
      bonus: special ? 0 : bonus,
      purpose,
    };
    const signature = JSON.stringify({ endpoint, ...fields });
    if (attempt.current?.signature !== signature)
      attempt.current = {
        signature,
        body: { ...fields, operationId: crypto.randomUUID() },
      };
    try {
      const message = await post<Message>(endpoint, attempt.current!.body);
      clearDraft(scope);
      rolled(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <form onSubmit={submit}>
        <fieldset className="abyss-roll-form-fields" disabled={busy}>
          <CocDraftNotice scope={scope} locked={busy} />
          <label>
            调查员
            <select value={characterId} onChange={(e) => setCharacterId(e.target.value)}>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.profile.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            检定类别
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setKey(e.target.value === "attribute" ? "STR" : "right-34");
              }}
            >
              <option value="skill">技能检定</option>
              <option value="attribute">属性检定</option>
              <option value="sanity">理智检定</option>
              <option value="luck">幸运检定</option>
            </select>
          </label>
          {kind === "skill" && (
            <label>
              使用技能
              <select value={key} onChange={(e) => setKey(e.target.value)}>
                {c.skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.specialty ? "（" + s.specialty + "）" : ""} · {s.value}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === "attribute" && (
            <label>
              使用属性
              <select value={key} onChange={(e) => setKey(e.target.value)}>
                {catalog.statKeys.map((k) => (
                  <option key={k} value={k}>
                    {catalog.statNames[k]} · {c.stats[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!special && (
            <div className="abyss-form-grid">
              <label>
                要求难度
                <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                  <option value="regular">通常</option>
                  <option value="hard">困难</option>
                  <option value="extreme">极难</option>
                </select>
              </label>
              <label>
                净奖励／惩罚骰
                <select value={bonus} onChange={(e) => setBonus(Number(e.target.value))}>
                  {[-2, -1, 0, 1, 2].map((n) => (
                    <option key={n} value={n}>
                      {n < 0 ? "惩罚 " + -n : n > 0 ? "奖励 " + n : "无"}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <p className="abyss-total">
            检定值 <strong>{target ?? 0}</strong>
          </p>
          <label>
            你打算做什么？
            <textarea
              required
              maxLength={500}
              rows={3}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="描述调查员的行动或本次检定原因"
            />
          </label>
          {channels && <SceneNote channels={channels} />}
          <CocError error={error} />
          <button className="abyss-primary" disabled={busy}>
            <Dices size={18} />
            {busy ? "命运即将揭晓…" : "掷出百分骰"}
          </button>
        </fieldset>
      </form>
    </>
  );
}

export function RollDialog({
  scenarioId,
  endpoint,
  close,
  ...props
}: {
  characters: Card[];
  catalog: Catalog;
  scenarioId: string;
  endpoint?: string;
  channels?: SceneChannels;
  close: () => void;
  rolled: (m: Message) => void;
}) {
  const target = endpoint ?? "/coc7/scenarios/" + scenarioId + "/rolls";
  const [busy] = useDraftBusy(useDraftScope(rollDraft(target)));
  return (
    <CocModal
      title="向未知发起检定"
      close={() => {
        if (!busy) close();
      }}
    >
      <RollForm {...props} endpoint={target} />
    </CocModal>
  );
}
