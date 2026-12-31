import { useEffect, useState } from "react";
import { ChannelNote } from "../platform/scene-chat/ChannelPicker";
import type { Channels } from "../platform/scene-chat/useChannels";
import type { ChannelTo } from "../platform/scene-chat/channels";
import type { FormEvent } from "react";
import { Dices } from "lucide-react";
import { post } from "../api";
import { QuickDice } from "../mobile/QuickDice";
import { diceBookKey, reportRoll } from "../mobile/DiceBook";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "../drafts";
import { CocDraftNotice, CocError, CocModal, skillName } from "./shared";
import { difficultyLabel, fellShort, levelLabel } from "./types";
import type { Card, Catalog, Message } from "./types";

export function RollResult({ message, animate }: { message: Message; animate: boolean }) {
  const r = message.roll!;
  if (r.kind === "custom")
    return r.terms ? (
      <FreeDiceResult roll={r} terms={r.terms} />
    ) : (
      <CustomRollResult
        roll={r}
        animate={animate}
        purpose={
          message.content.startsWith(`${r.expression}：`)
            ? message.content.slice(r.expression.length + 1)
            : r.purpose
        }
      />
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
  purpose,
}: {
  roll: Extract<NonNullable<Message["roll"]>, { kind: "custom" }>;
  animate: boolean;
  purpose?: string;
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
      {purpose && purpose !== "自定义掷骰" && <p>{purpose}</p>}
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
          <small>{difficultyLabel[r.difficulty]}</small>
        </span>
        <b>{done ? (levelLabel[r.level] ?? r.level) : "命运揭晓中…"}</b>
      </div>
      {done && fellShort(r) && <p className="abyss-muted">未达到本次要求的成功等级</p>}
      {done &&
        r.combatId &&
        (r.label === "医学" || (r.label === "急救" && r.level === "fumble")) && (
          <p className="abyss-muted">未自动改变 HP，请 KP 裁定救治后果。</p>
        )}
      <footer>
        十位 {r.tens.map((t) => String(t * 10).padStart(2, "0")).join(" / ")} · 个位 {r.units}
        {r.bonus !== 0 &&
          ` · ${r.bonus > 0 ? "奖励" : "惩罚"} ${Math.abs(r.bonus)} 枚 · 候选 ${r.candidates.join(" / ")}`}
      </footer>
    </div>
  );
}
export type RollPreset = {
  characterId: string;
  kind: "skill" | "attribute" | "sanity" | "luck";
  key: string;
};
// A check opened on a sheet must not inherit a pending action for another skill or seat.
const rollDraft = (endpoint: string, preset?: RollPreset) =>
  `coc-roll:${endpoint}` + (preset ? `:${preset.characterId}:${preset.kind}:${preset.key}` : "");
export function RollForm({
  characters,
  mobileUser,
  catalog,
  endpoint,
  preset,
  channels,
  rolled,
}: {
  characters: Card[];
  mobileUser?: string;
  catalog: Catalog;
  endpoint: string;
  preset?: RollPreset;
  /** The scene channels the roll may go to; none in a whisper. */
  channels?: Channels;
  rolled: (m: Message) => void;
}) {
  const scope = useDraftScope(rollDraft(endpoint, preset));
  const [chosenId, setCharacterId] = useDraftState(scope, "characterId", characters[0].id),
    [kind, setKind] = useDraftState<string>(scope, "kind", preset?.kind ?? "skill"),
    [key, setKey] = useDraftState(scope, "key", preset?.key ?? "right-34"),
    [difficulty, setDifficulty] = useDraftState(scope, "difficulty", "regular"),
    [bonus, setBonus] = useDraftState(scope, "bonus", 0),
    [purpose, setPurpose] = useDraftState(scope, "purpose", ""),
    [busy, setBusy] = useDraftBusy(scope),
    [error, setError] = useState("");
  // The drafted investigator may have left the scenario since.
  const c = characters.find((c) => c.id === chosenId) ?? characters[0];
  const characterId = c.id;
  const skill = kind === "skill" ? c.skills.find((s) => s.id === key) : undefined;
  const target =
    kind === "attribute"
      ? c.stats[key]
      : kind === "skill"
        ? skill?.value
        : kind === "sanity"
          ? c.resources.san
          : c.resources.luck;
  const special = kind === "sanity" || kind === "luck";
  const book = diceBookKey(mobileUser, endpoint, "check", characterId);
  const check = special ? kind : `${kind}:${key}`;
  const attempt = useDraftRef<{
    signature: string;
    body: Record<string, unknown>;
  } | null>(scope, "attempt", null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    let to: ChannelTo | undefined;
    try {
      to = channels?.speakIn();
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy(true);
    setError("");
    const fields = {
      ...to,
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
      const recent = !to?.scene && !to?.faction && message.visibility !== "keeper" ? book : "";
      reportRoll("success", recent, check);
      clearDraft(scope);
      rolled(message);
    } catch (e) {
      reportRoll("failure");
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
          {preset ? (
            <p className="m3-check" data-kind={kind} data-key={key}>
              {c.profile.name} ·{" "}
              {kind === "skill"
                ? skill
                  ? skillName(skill, catalog)
                  : "该技能已不可用"
                : kind === "attribute"
                  ? catalog.statNames[key]
                  : kind === "sanity"
                    ? "理智"
                    : "幸运"}
              <small>发往当前频道 · 不是私骰</small>
            </p>
          ) : (
            <>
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
              {book && (
                <QuickDice
                  scope={book}
                  disabled={busy}
                  choices={[
                    ...[...c.skills]
                      .sort((a, b) => b.value - a.value)
                      .map((s) => ({
                        value: `skill:${s.id}`,
                        label: `${skillName(s, catalog)} ${s.value}`,
                      })),
                    ...catalog.statKeys.map((k) => ({
                      value: `attribute:${k}`,
                      label: `${catalog.statNames[k]} ${c.stats[k]}`,
                    })),
                    { value: "sanity", label: "理智" },
                    { value: "luck", label: "幸运" },
                  ]}
                  value={check}
                  onChange={(next) => {
                    const [category, ...id] = next.split(":");
                    setKind(category);
                    setKey(id.join(":"));
                  }}
                />
              )}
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
            </>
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
          {channels && <ChannelNote channels={channels} />}
          <CocError error={error} />
          <button className="abyss-primary" disabled={busy || target === undefined}>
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
  mobileUser?: string;
  catalog: Catalog;
  scenarioId: string;
  endpoint?: string;
  preset?: RollPreset;
  channels?: Channels;
  close: () => void;
  rolled: (m: Message) => void;
}) {
  const target = endpoint ?? "/coc7/scenarios/" + scenarioId + "/rolls";
  const [busy] = useDraftBusy(useDraftScope(rollDraft(target, props.preset)));
  const chosen = props.preset?.characterId;
  const cards = chosen ? props.characters.filter((c) => c.id === chosen) : props.characters;
  if (!cards.length) return null;
  return (
    <CocModal
      title="向未知发起检定"
      close={() => {
        if (!busy) close();
      }}
    >
      <RollForm {...props} characters={cards} endpoint={target} />
    </CocModal>
  );
}
