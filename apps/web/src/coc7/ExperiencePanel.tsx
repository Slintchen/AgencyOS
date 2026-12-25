import { useCallback, useEffect, useRef, useState } from "react";
import { ListChecks } from "lucide-react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import { CocError, CocModal } from "./shared";
import { useTableRefresh } from "./tableEvents";
import type { Card, Catalog, Scenario } from "./types";
import {
  continuationLabel,
  eligible,
  growthRequest,
  growthTargets,
  markRequest,
  previewCards,
  resultText,
  resumeGrowth,
  retryExperience,
  skillName,
  unfinishedGrowth,
  type ExperienceCard,
  type ExperienceRequest,
  type GrowthBatch,
  type Intermission,
  type MarkAction,
} from "./experienceRules";
import "./experience.css";

type Props = {
  scenario: Scenario;
  me: string;
  cards: Card[];
  changed: () => void;
  catalog: Catalog | null;
};
type Grow = (action: Parameters<typeof growthRequest>[1]) => void;

function Marks({ card, mark }: { card: ExperienceCard; mark?: (action: MarkAction) => void }) {
  const options = card.skills.filter(eligible);
  const [chosen, choose] = useState("");
  const selected = options.find((s) => s.skillId === chosen);
  const records = card.skills.filter((s) => s.marked || s.settled || (mark && s.sources.length));
  const confirmed = options.filter((s) => s.marked).length;
  return (
    <section>
      <div className="experience-row">
        <strong>
          {card.name} · 第 {card.cycle} 周期
        </strong>
        <span>{confirmed} 项待成长</span>
      </div>
      {mark && (
        <div className="experience-row experience-manual">
          <label>
            补标技能
            <select value={selected?.skillId ?? ""} onChange={(e) => choose(e.target.value)}>
              <option value="">请选择技能</option>
              {options.map((s) => (
                <option key={s.skillId} value={s.skillId}>
                  {skillName(s)} · {s.value}%{s.marked && " · 已标记"}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!selected}
            onClick={() => {
              if (selected) mark({ action: "add", skillId: selected.skillId });
            }}
          >
            手动补标
          </button>
        </div>
      )}
      {!records.length && <p className="abyss-muted">本周期暂无成长记录。</p>}
      {records.map((s) => (
        <article className="experience-skill" data-skill-id={s.skillId} key={s.skillId}>
          <div className="experience-row">
            <b>
              {skillName(s)} · {s.value}%
            </b>
            <strong>{s.settled ? "本周期已结算" : s.marked ? "☑ 待成长" : "成长候选"}</strong>
          </div>
          {s.marked && s.settled && <small>另有未消费的标记，将带入下一周期。</small>}
          {s.marked && s.specialty && <small>待成长期间不能更换此专长。</small>}
          {mark &&
            s.sources.map((source, index) => {
              const candidate = source.status === "candidate";
              const target = { skillId: s.skillId, sourceId: source.sourceId };
              return (
                <div className="experience-source experience-row" key={source.sourceId}>
                  <span>
                    {index + 1}. {source.kind === "manual" ? "手动补标" : "检定"} ·{" "}
                    {candidate ? "成长候选" : "已确认"}
                    <small>{new Date(source.markedAt).toLocaleString("zh-CN")}</small>
                  </span>
                  <div className="experience-actions">
                    {candidate && eligible(s) && (
                      <button type="button" onClick={() => mark({ action: "confirm", ...target })}>
                        确认标记
                      </button>
                    )}
                    <button type="button" onClick={() => mark({ action: "revoke", ...target })}>
                      {candidate ? "忽略候选" : "撤销来源"}
                    </button>
                  </div>
                </div>
              );
            })}
          {mark && s.sources.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(`撤销「${skillName(s)}」本周期的全部来源，包括尚未确认的候选？`)
                ) {
                  mark({ action: "revokeAll", skillId: s.skillId });
                }
              }}
            >
              全部撤标
            </button>
          )}
        </article>
      ))}
      {mark && (
        <div className="experience-row">
          <small>
            {confirmed ? "请先结算或撤销全部待成长标记。" : "新周期会略过尚未确认的候选。"}
          </small>
          <button
            type="button"
            disabled={!!confirmed}
            onClick={() => {
              if (window.confirm(`为「${card.name}」开启下一周期？未确认候选将被略过。`))
                mark({ action: "nextCycle" });
            }}
          >
            开启下一周期
          </button>
        </div>
      )}
    </section>
  );
}

function Preview({
  cards,
  grow,
  cancel,
}: {
  cards: ExperienceCard[];
  grow: Grow;
  cancel: () => void;
}) {
  const [error, setError] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const targets = growthTargets(cards, new FormData(e.currentTarget));
        if (!targets.length) return setError("请至少选择一项待成长技能。");
        grow({ cards: targets });
      }}
    >
      <h3>幕间成长结算</h3>
      <p>按卡分别结算，每项仅掷一次 D100。即使成长 +0 也消耗所选标记。取消勾选可留待下次。</p>
      {cards.map((c) => (
        <section className="experience-skill" key={c.cardId}>
          <b>
            {c.name} · 第 {c.cycle} 周期
          </b>
          {c.skills.map((s) => (
            <label className="abyss-check" key={s.skillId}>
              <input type="checkbox" name={c.cardId} value={s.skillId} defaultChecked />
              {skillName(s)} · {s.value}%
            </label>
          ))}
        </section>
      ))}
      <CocError error={error} />
      <div className="experience-actions">
        <button type="submit" className="abyss-primary">
          确认结算
        </button>
        <button type="button" onClick={cancel}>
          取消结算
        </button>
      </div>
    </form>
  );
}

const statuses = { done: "已完成", conflict: "版本冲突", pending: "待续", skipped: "已跳过" };

function Receipt({
  batch,
  cards,
  grow,
}: {
  batch: GrowthBatch;
  cards: ExperienceCard[];
  grow: Grow;
}) {
  const continuation = continuationLabel(batch);
  return (
    <section className="experience-receipt" aria-label="幕间成长回执">
      <strong>幕间成长 · {batch.complete ? "已完成" : "待处理"}</strong>
      {batch.cards.some((c) => c.status === "pending") && (
        <p>处理冲突时，批次中其他待续项也会继续。已完成项不会重掷。</p>
      )}
      {batch.cards.map((row) => {
        const card = cards.find((c) => c.cardId === row.characterId);
        const find = (id: string) => card?.skills.find((s) => s.skillId === id);
        return (
          <div className="experience-skill" key={row.characterId}>
            <b>
              {card?.name ?? "原调查员"} · {statuses[row.status]}
            </b>
            {row.results?.map((result) => {
              const skill = find(result.skillId);
              return (
                <div key={result.skillId}>
                  {skill ? skillName(skill) : result.skillId} · {resultText(result)}
                </div>
              );
            })}
            {!batch.complete && row.status === "conflict" && card && (
              <>
                <p>
                  请核对最新卡片（版本 {card.version}）。仅续办此卡原选技能；跳过则保留未结标记。
                </p>
                {row.skillIds?.map((id) => {
                  const s = find(id);
                  return (
                    <div key={id}>
                      {s
                        ? `${skillName(s)} · ${s.value}%${s.marked && !s.settled ? "" : " · 已无待结标记"}`
                        : `${id} · 技能已变动`}
                    </div>
                  );
                })}
                <div className="experience-actions">
                  <button type="button" onClick={() => grow(resumeGrowth(batch, card))}>
                    已核对，续办此卡
                  </button>
                  <button type="button" onClick={() => grow(resumeGrowth(batch, card, true))}>
                    跳过此卡
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}
      {continuation && (
        <button type="button" onClick={() => grow(resumeGrowth(batch))}>
          {continuation}
        </button>
      )}
    </section>
  );
}

/** Room keys this tool by session, table, role and status. Only the authorized projection is
 * displayed, never the live room sheet as a substitute for a missing historical snapshot. */
export function ExperiencePanel({ scenario, me, changed }: Props) {
  const keeper = me === scenario.keeperId && scenario.status === "active";
  const ended = scenario.status === "completed";
  const base = `/coc7/scenarios/${scenario.id}`;
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<ExperienceCard[]>();
  const [cardId, selectCard] = useState("");
  const [preview, setPreview] = useState<ExperienceCard[]>();
  const [batches, setBatches] = useState<GrowthBatch[]>([]);
  const [receipt, setReceipt] = useState<GrowthBatch>();
  const [pending, setPending] = useState<ExperienceRequest>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const live = useRef(false),
    serial = useRef(0),
    sending = useRef(false);

  const refresh = useCallback(async () => {
    const seq = ++serial.current,
      gen = sessionGeneration();
    const valid = () => live.current && isCurrentSession(gen) && seq === serial.current;
    try {
      const [view, unfinished] = await Promise.all([
        api<{ cards: ExperienceCard[] }>(base + "/experience"),
        keeper ? api<Intermission>(base + "/intermission") : null,
      ]);
      if (!valid()) return;
      setCards(view.cards);
      setBatches(unfinishedGrowth(unfinished));
      setLoadError("");
    } catch (e) {
      if (!valid()) return;
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        setCards(undefined);
        setPreview(undefined);
        setReceipt(undefined);
        setBatches([]);
        setPending(undefined);
      }
      setLoadError((e as Error).message);
    }
  }, [base, keeper]);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useTableRefresh(
    scenario.id,
    ["room", "chat", "whispers"],
    () => {
      if (open && !ended && !sending.current) void refresh();
    },
    5000,
    20000,
  );

  async function send(request: ExperienceRequest) {
    if (!keeper || sending.current || (pending && request !== pending)) return;
    const gen = sessionGeneration();
    sending.current = true;
    serial.current++;
    setBusy(true);
    setError("");
    setPreview(undefined);
    try {
      const result = await api<GrowthBatch | { cards: ExperienceCard[] }>(request.path, {
        method: request.method,
        body: request.body,
      });
      if (!live.current || !isCurrentSession(gen)) return;
      setPending(undefined);
      if ("complete" in result) {
        setReceipt(result.complete ? result : undefined);
        setBatches((old) => [
          ...(result.complete ? [] : [result]),
          ...old.filter((b) => b.operationId !== result.operationId),
        ]);
      } else {
        setCards(result.cards);
        setReceipt(undefined);
      }
      changed();
    } catch (e) {
      if (!live.current || !isCurrentSession(gen)) return;
      const retry = !(e instanceof ApiError) || retryExperience(e.status);
      setPending(retry ? request : undefined);
      setError(
        (e as Error).message +
          (e instanceof ApiError && e.status === 409 ? " 请核对最新记录后再操作。" : ""),
      );
    } finally {
      if (live.current && isCurrentSession(gen)) {
        await refresh();
        sending.current = false;
        setBusy(false);
      }
    }
  }

  const card = cards?.find((c) => c.cardId === cardId) ?? cards?.[0];
  const grow: Grow = (action) => void send(growthRequest(scenario.id, action));
  const available = previewCards(cards ?? []);
  return (
    <>
      <button
        type="button"
        className="abyss-rules-button"
        onClick={() => {
          setOpen(true);
          if (!sending.current) void refresh();
        }}
      >
        <ListChecks size={16} />
        成长标记{pending ? " · 待核对" : batches.length > 0 && " · 待续"}
      </button>
      {open && (
        <CocModal
          wide
          title="成长标记"
          close={() => {
            setOpen(false);
            setPreview(undefined);
          }}
        >
          <div className="coc-experience">
            <div className="experience-row">
              <span>
                {ended
                  ? "结团快照 · 只读"
                  : "自然成功只记候选。KP 确认后，同技能多个来源只成长一次。"}
              </span>
              <button type="button" disabled={busy} onClick={() => void refresh()}>
                刷新标记
              </button>
            </div>
            <CocError error={loadError} />
            <CocError error={error} />
            {!cards && !loadError && <p>正在读取成长记录…</p>}
            {cards && !cards.length && (
              <p>{ended ? "这份快照没有成长记录。" : "暂无可查看的调查员。"}</p>
            )}
            {keeper && pending && (
              <div className="abyss-operation-pending">
                <p>结果尚未确认。重试将沿用原编号、版本和内容。</p>
                <div className="experience-actions">
                  <button type="button" disabled={busy} onClick={() => void send(pending)}>
                    按原请求重试
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("已核对记录？清除本机待确认项不会撤销服务器操作。")) {
                        setPending(undefined);
                        setError("");
                      }
                    }}
                  >
                    已核对，清除待确认项
                  </button>
                </div>
              </div>
            )}
            {cards && (
              <fieldset disabled={busy || !!pending || !!loadError}>
                {keeper && preview ? (
                  <Preview cards={preview} grow={grow} cancel={() => setPreview(undefined)} />
                ) : (
                  <>
                    {keeper && receipt && <Receipt batch={receipt} cards={cards} grow={grow} />}
                    {keeper &&
                      batches.map((batch) => (
                        <Receipt key={batch.operationId} batch={batch} cards={cards} grow={grow} />
                      ))}
                    {keeper && card && (
                      <div className="experience-row experience-manual">
                        <label>
                          选择调查员
                          <select value={card.cardId} onChange={(e) => selectCard(e.target.value)}>
                            {cards.map((c) => (
                              <option key={c.cardId} value={c.cardId}>
                                {c.name} ·{" "}
                                {
                                  c.skills.filter((s) =>
                                    s.sources.some((s) => s.status === "candidate"),
                                  ).length
                                }{" "}
                                项候选
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          className="abyss-primary"
                          type="button"
                          disabled={!available.length || !!batches.length}
                          onClick={() => setPreview(available)}
                        >
                          幕间成长结算
                        </button>
                      </div>
                    )}
                    {keeper && card ? (
                      <Marks
                        key={`${card.cardId}:${card.version}`}
                        card={card}
                        mark={(action) => void send(markRequest(scenario.id, card, action))}
                      />
                    ) : (
                      cards.map((c) => <Marks key={c.cardId} card={c} />)
                    )}
                  </>
                )}
              </fieldset>
            )}
          </div>
        </CocModal>
      )}
    </>
  );
}
