import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, isCurrentSession, sessionGeneration } from "../api";
import { viewQuery, type ChannelKey } from "../platform/scene-chat/channels";
import type { Channels } from "../platform/scene-chat/useChannels";
import { ChannelNote } from "../platform/scene-chat/ChannelPicker";
import { CocError, CocModal } from "./shared";
import type { MessagePage } from "./messages";
import { levelLabel, type Card, type Scenario } from "./types";
import {
  dayFields,
  eligibleRolls,
  episodeFields,
  hintNames,
  lossPlan,
  modeNames,
  optionalNumber,
  symptoms,
  text,
  visibleSeats,
  type Mode,
  type RollChoice,
  type SanityView,
  type Seat,
} from "./sanityRules";
import { action, useSanity, type Request } from "./sanitySession";
import "./sanity.css";

type Props = {
  scenario: Scenario;
  dialog?: { id: string; select: (id: string) => void; close: () => void };
  me: string;
  cards: Card[];
  changed: () => void;
  channels: Channels;
};
type Panel = ReturnType<typeof useSanity>;
type Controls = {
  panel: Panel;
  channels: Channels;
  card: SanityView;
  seat: Seat;
  keeperId: string;
};
function submit(e: FormEvent<HTMLFormElement>, panel: Panel, fn: (form: FormData) => void) {
  e.preventDefault();
  try {
    panel.setError("");
    fn(new FormData(e.currentTarget));
  } catch (err) {
    panel.setError((err as Error).message);
  }
}
function Destination({
  channels,
  keeperOnly = false,
  group = false,
}: {
  channels: Channels;
  keeperOnly?: boolean;
  group?: boolean;
}) {
  const [value, setValue] = useState(keeperOnly ? "keeper" : "whisper");
  return (
    <>
      <label>
        发送范围
        <select name="audience" value={value} onChange={(e) => setValue(e.target.value)}>
          {keeperOnly && <option value="keeper">仅守密人记录</option>}
          <option value="whisper">
            {group ? "分别私聊" : keeperOnly ? "仅私聊本人" : "仅私聊 KP"}
          </option>
          <option value="channel">公开至当前频道</option>
        </select>
      </label>
      {value === "channel" && (
        <>
          <ChannelNote channels={channels} />
          <small>频道内所有人均可见发送内容。</small>
        </>
      )}
    </>
  );
}
function Status({ card }: { card: SanityView }) {
  const { episode, bout } = card;
  return (
    <div className="abyss-mind-status">
      <strong>{modeNames[card.mode]}</strong>
      <div className="abyss-mini-resources">
        <span>第 {card.gameDay} 日</span>
        <span>
          SAN <b>{card.san}</b>
        </span>
        <span>
          日初 <b>{card.dayStartSan}</b>
        </span>
        <span>
          日损{" "}
          <b>
            {card.dayLoss} / {card.threshold}
          </b>
        </span>
      </div>
      {episode && (
        <div>
          总时长 {episode.totalHours === undefined ? "未定" : `${episode.totalHours} 小时`} · 已过{" "}
          {episode.elapsedHours} 小时
          {episode.totalHours !== undefined &&
            ` · 剩余 ${Math.max(0, episode.totalHours - episode.elapsedHours)} 小时`}
        </div>
      )}
      {bout && (
        <div>
          {bout.kind === "realtime" ? "实时发作" : "总结发作"}
          {bout.rounds !== undefined && ` · ${bout.rounds} 轮`}
          {bout.hours !== undefined && ` · ${bout.hours} 小时`}
        </div>
      )}
      {!!card.conditions?.length && (
        <p>本桌病症：{card.conditions.join("、")}。诱因出现时，可由 KP 酌情加惩罚骰。</p>
      )}
      {!!card.history?.length && (
        <details>
          <summary>往日记录</summary>
          {card.history.map((d) => (
            <div key={d.gameDay}>
              第 {d.gameDay} 日 · 日初 {d.dayStartSan} · 日损 {d.dayLoss}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
function Feedback({ result }: { result: NonNullable<Panel["result"]> }) {
  const { kind, receipt: r } = result;
  const label = {
    reality: "现实认知",
    int: "INT",
    settle: "理智损失",
    draw: "症状草稿",
    state: "状态已记录",
    roll: "",
    day: "",
    prompt: "",
  }[kind];
  return (
    <div className="abyss-mind-receipt" role="status">
      <small>上次操作回执 · 第 {r.card.gameDay} 日</small>
      <strong>{label}</strong>
      {r.value !== undefined && ` · ${r.value}`}
      {r.target !== undefined && ` / ${r.target}`}
      {r.success !== undefined && (r.success ? " · 成功" : " · 失败")}
      {r.actualLoss !== undefined && (
        <>
          <div>
            原始 {r.rawLoss} · 建议 {r.suggestedLoss} · 实扣 {r.actualLoss}
          </div>
          <b>
            SAN {r.before} → {r.card.san}
          </b>{" "}
          · 今日累计 {r.card.dayLoss} / 阈值 {r.card.threshold}
        </>
      )}
      {kind === "reality" && (
        <div>
          {r.success ? "建议看穿幻觉。" : "建议扣 1 SAN，复核潜伏复发。"}
          本次投骰不自动扣点，实际损失以最新理智记录为准。
        </div>
      )}
      {kind === "draw" && <div>{symptoms[(r.value ?? 0) - 1]}（未发送）</div>}
      {r.hint && <div>{hintNames[r.hint]}</div>}
    </div>
  );
}

/** Fetch only the selected thread, on demand. Changing the audience unmounts this form. */
function LossForm({
  card,
  seat,
  keeperId,
  panel,
  channels,
  to,
}: { to: ChannelKey | "whisper" } & Controls) {
  const privateRoll = to === "whisper";
  const root = panel.base + (privateRoll ? `/whispers/${seat.userId}` : "");
  const [rolls, setRolls] = useState<RollChoice[]>([]),
    [selected, select] = useState("");
  const [before, setBefore] = useState<string>(),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [plan, setPlan] = useState<{ request: Request; forecast: string }>();
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  async function load(cursor?: string) {
    const params = new URLSearchParams(privateRoll ? {} : viewQuery(to));
    if (cursor) params.set("before", cursor);
    const n = ++generation.current,
      gen = sessionGeneration();
    setLoading(true);
    setPlan(undefined);
    setError("");
    try {
      const page = await api<MessagePage>(root + "/messages" + (params.size ? `?${params}` : ""));
      if (generation.current !== n || !isCurrentSession(gen)) return;
      const next = eligibleRolls(page.items, seat, keeperId, to).reverse();
      setRolls(cursor ? [...rolls, ...next] : next);
      setBefore(page.hasMore ? page.items[0]?.id : undefined);
      if (!cursor) select("");
    } catch (err) {
      if (generation.current !== n || !isCurrentSession(gen)) return;
      setRolls([]);
      setBefore(undefined);
      select("");
      setError((err as Error).message);
    } finally {
      if (generation.current === n) setLoading(false);
    }
  }
  const current = rolls.find((r) => r.id === selected);
  const reality = privateRoll && current?.purpose === "现实认知检定";
  return (
    <form
      onChange={() => setPlan(undefined)}
      onSubmit={(e) =>
        submit(e, panel, (form) => {
          const { fields, forecast } = lossPlan(form, card, rolls);
          setPlan({
            forecast,
            request: action("settle", root + "/sanity/settle", {
              ...fields,
              ...(privateRoll ? {} : channels.speakIn()),
            }),
          });
        })
      }
    >
      {!privateRoll && <ChannelNote channels={channels} />}
      <label>
        理智原骰
        <select
          name="rollMessageId"
          aria-label="理智原骰"
          value={selected}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">KP 代掷</option>
          {rolls.map((r) => (
            <option key={r.id} value={r.id}>
              {r.value} / {r.target} · {levelLabel[r.level]} · {r.purpose}
            </option>
          ))}
        </select>
      </label>
      <div className="abyss-actions">
        <button type="button" disabled={loading} onClick={() => void load()}>
          刷新原骰
        </button>
        {before && (
          <button type="button" disabled={loading} onClick={() => void load(before)}>
            更早的原骰
          </button>
        )}
      </div>
      <CocError error={error} />
      <small>
        {current
          ? `${current.purpose} · ${levelLabel[current.level]}`
          : "可刷新后选择已有理智骰；不选则由 KP 代掷。"}
        大失败取失败式最大值。
      </small>
      <div className="abyss-mind-pair" key={String(reality)}>
        <label>
          成功损失
          <input name="successLoss" defaultValue="0" required maxLength={12} />
        </label>
        <label>
          失败损失
          <input name="failureLoss" defaultValue={reality ? "1" : "1D6"} required maxLength={12} />
        </label>
      </div>
      <label>
        恐怖源代号（可选）
        <input name="sourceKey" maxLength={64} />
      </label>
      <div className="abyss-mind-pair">
        <label>
          单源上限
          <input name="sourceCap" type="number" min={0} max={999} />
        </label>
        <label>
          指定损失
          <input name="overrideLoss" placeholder="按建议" type="number" min={0} max={999} />
        </label>
      </div>
      <label>
        原因（仅 KP）
        <input name="reason" maxLength={500} />
      </label>
      {plan ? (
        <div className="abyss-mind-receipt">
          <strong>
            {seat.characterName} · {privateRoll ? "私聊" : "当前频道"}
          </strong>
          <p>{plan.forecast}</p>
          <small>确认后才掷所需的骰并扣除 SAN。</small>
          <div className="abyss-actions">
            <button type="button" onClick={() => setPlan(undefined)}>
              取消
            </button>
            <button
              type="button"
              className="abyss-primary"
              onClick={() => {
                setPlan(undefined);
                void panel.send(plan.request);
              }}
            >
              确认扣点
            </button>
          </div>
        </div>
      ) : (
        <button disabled={loading}>结算理智损失</button>
      )}
    </form>
  );
}
function Loss(props: Controls) {
  const [privateRoll, setPrivate] = useState(true);
  const to = privateRoll ? "whisper" : props.channels.target;
  return (
    <details>
      <summary>理智损失</summary>
      <label>
        结算受众
        <select
          aria-label="结算受众"
          value={privateRoll ? "whisper" : "channel"}
          onChange={(e) => setPrivate(e.target.value === "whisper")}
        >
          <option value="whisper">仅私聊本人</option>
          <option value="channel">当前频道</option>
        </select>
      </label>
      {to ? (
        <LossForm key={`${to}:${props.card.version}`} {...props} to={to} />
      ) : (
        <p>请先选择发言频道。</p>
      )}
    </details>
  );
}

function Duration({ name, label }: { name: string; label: string }) {
  const [roll, setRoll] = useState(false);
  return (
    <div>
      <label>
        {label}
        <input
          name={name}
          disabled={roll}
          type="number"
          min={1}
          max={999}
          placeholder={roll ? "按 1D10 决定" : "可略过"}
        />
      </label>
      <label>
        <input
          type="checkbox"
          name={name + "Roll"}
          checked={roll}
          onChange={(e) => setRoll(e.target.checked)}
        />
        掷 1D10 决定{label}
      </label>
    </div>
  );
}
function Madness({ card, channels, panel }: Controls) {
  const path = `${panel.base}/characters/${card.characterId}/madness`;
  const [mode, setMode] = useState<Mode>(
    card.mode.startsWith("indefinite_") ? "indefinite_active" : "temporary_active",
  );
  const [kind, setKind] = useState("realtime");
  const active = mode.endsWith("_active"),
    temporary = mode.startsWith("temporary_");
  const draw =
    panel.result?.kind === "draw" && panel.result.receipt.card.characterId === card.characterId
      ? panel.result
      : undefined;
  // After a ruling, clear the instruction, recipients and durations. A draw is only a draft.
  const submitted =
    panel.lastRuling?.characterId === card.characterId ? panel.lastRuling.version : 0;
  const send = (fields: object) =>
    void panel.send(action("state", path, { version: card.version, ...fields }));
  return (
    <details>
      <summary>疯狂与发作</summary>
      <div className="abyss-actions">
        {card.mode.endsWith("_active") && (
          <button
            type="button"
            onClick={() => send({ mode: card.mode.replace("_active", "_latent") })}
          >
            转入潜伏
          </button>
        )}
        {card.mode !== "lucid" && (
          <button type="button" onClick={() => send({ mode: "lucid" })}>
            确认康复
          </button>
        )}
      </div>
      <form
        key={submitted}
        onSubmit={(e) =>
          submit(e, panel, (form) => {
            const fields = episodeFields(form, card);
            send({ ...fields, ...(fields.audience === "channel" ? channels.speakIn() : {}) });
          })
        }
      >
        <label>
          裁定状态
          <select name="mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            {Object.entries(modeNames).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {temporary && (
          <>
            {card.mode.startsWith("temporary_") ? (
              <small>沿用原总时钟，复发或转潜伏不重掷。</small>
            ) : (
              <Duration name="totalHours" label="总时长（游戏小时）" />
            )}
            <label>
              已过游戏小时
              <input
                type="number"
                name="elapsedHours"
                min={0}
                max={9999}
                placeholder={String(card.episode?.elapsedHours ?? 0)}
              />
            </label>
          </>
        )}
        {active && (
          <>
            <label>
              发作方式
              <select name="boutKind" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="realtime">实时发作</option>
                <option value="summary">总结发作</option>
              </select>
            </label>
            {temporary && kind === "summary" ? (
              <small>总结发作包含在临时疯狂的剩余时长内。</small>
            ) : (
              <Duration
                key={kind}
                name="duration"
                label={kind === "realtime" ? "发作轮数" : "切场小时"}
              />
            )}
            {kind === "realtime" && (
              <button
                type="button"
                onClick={() =>
                  void panel.send(
                    action("draw", path, { version: card.version, drawSymptom: true }),
                  )
                }
              >
                抽取症状
              </button>
            )}
          </>
        )}
        <Destination channels={channels} keeperOnly />
        <label>
          发作或治疗说明
          <textarea
            key={draw?.request.body ?? "manual"}
            name="text"
            defaultValue={draw ? symptoms[(draw.receipt.value ?? 0) - 1] : ""}
            rows={3}
            maxLength={500}
            placeholder="可改写，也可留空口述"
          />
        </label>
        <label>
          裁定原因（仅 KP）
          <input name="reason" maxLength={500} />
        </label>
        <button>{active ? "开始发作" : "确认状态"}</button>
      </form>
      <details>
        <summary>病症与日账校正</summary>
        <form
          key={card.version}
          onSubmit={(e) =>
            submit(e, panel, (form) => {
              const conditions = (text(form, "conditions") ?? "")
                .split(/\r?\n/)
                .map((x) => x.trim())
                .filter(Boolean);
              if (conditions.length > 20 || conditions.some((x) => x.length > 80))
                throw new Error("最多 20 项病症，每项最多 80 字。");
              send({
                conditions,
                dayStartSan: optionalNumber(form, "dayStartSan"),
                dayLoss: optionalNumber(form, "dayLoss"),
                reason: text(form, "reason"),
              });
            })
          }
        >
          <label>
            本桌病症（每行一项，本人可见）
            <textarea name="conditions" rows={3} defaultValue={card.conditions.join("\n")} />
          </label>
          <div className="abyss-mind-pair">
            <label>
              日初 SAN
              <input
                type="number"
                min={0}
                max={99}
                name="dayStartSan"
                placeholder={String(card.dayStartSan)}
              />
            </label>
            <label>
              今日损失
              <input
                type="number"
                min={0}
                max={9999}
                name="dayLoss"
                placeholder={String(card.dayLoss)}
              />
            </label>
          </div>
          <label>
            校正原因（仅 KP）
            <input name="reason" maxLength={500} />
          </label>
          <button>保存病症与日账</button>
        </form>
      </details>
    </details>
  );
}

function Invitations({
  panel,
  channels,
  seats,
}: {
  panel: Panel;
  channels: Channels;
  seats: Seat[];
}) {
  return (
    <details>
      <summary>群发理智检定</summary>
      <form
        onSubmit={(e) =>
          submit(e, panel, (form) => {
            const characterIds = form.getAll("characterIds"),
              audience = text(form, "audience");
            if (!characterIds.length) throw new Error("请至少勾选一名调查员。");
            void panel.send(
              action("prompt", panel.base + "/sanity/prompts", {
                characterIds,
                audience,
                text: text(form, "text"),
                ...(audience === "channel" ? channels.speakIn() : {}),
              }),
            );
          })
        }
      >
        {seats.map((s) => (
          <label key={s.characterId}>
            <input type="checkbox" name="characterIds" value={s.characterId} />
            {s.characterName}
          </label>
        ))}
        <Destination channels={channels} group />
        <label>
          检定说明
          <textarea name="text" maxLength={500} placeholder="例如：面对恐怖，理智损失 0/1D6" />
        </label>
        <small>仅发送邀请，不扣点。请逐人选取原骰核对损失，未回应者可跳过。</small>
        <button>发送检定邀请</button>
      </form>
    </details>
  );
}
const dayLabels = { pending: "待恢复", done: "已完成", conflict: "版本冲突", skipped: "已跳过" };
function NewDay({ panel, seats }: { panel: Panel; seats: Seat[] }) {
  const { data, day } = panel;
  if (!data) return null;
  const resume = day?.complete ? undefined : day;
  const advance = (conflicts = false) => {
    try {
      void panel.send(
        action("day", panel.base + "/sanity/new-day", dayFields(data, resume, conflicts)),
      );
    } catch (e) {
      panel.setError((e as Error).message);
    }
  };
  return (
    <details>
      <summary>推进新日</summary>
      {day && (
        <div>
          <strong>
            第 {day.day} 日 · {day.complete ? "已完成" : "处理中"}
          </strong>
          {day.cards.map((r) => (
            <div key={r.characterId}>
              {seats.find((s) => s.characterId === r.characterId)?.characterName ?? "原调查员"} ·{" "}
              {dayLabels[r.status]}
            </div>
          ))}
        </div>
      )}
      <p>本桌全员以当前 SAN 为新基线，日损归零。不恢复 SAN，不影响其他桌。</p>
      {seats.map((s) => {
        const c = data.cards.find((c) => c.characterId === s.characterId);
        return (
          c && (
            <div key={s.characterId}>
              {s.characterName} · SAN {c.san} · 版本 {c.version}
            </div>
          )
        );
      })}
      {!resume ? (
        <>
          <p>
            第 {data.gameDay} 日 → 第 {data.gameDay + 1} 日
          </p>
          <button type="button" onClick={() => advance()}>
            确认推进新日
          </button>
        </>
      ) : (
        <>
          {resume.cards.some((r) => r.status === "conflict") && (
            <button type="button" onClick={() => advance(true)}>
              核对最新版本后续办冲突卡
            </button>
          )}
          <button type="button" onClick={() => advance()}>
            恢复未完成项
          </button>
        </>
      )}
    </details>
  );
}
function Checks({ panel, card, channels, keeperId, keeper }: Controls & { keeper: boolean }) {
  const path = `${panel.base}/characters/${card.characterId}`;
  return (
    <>
      <div className="abyss-actions">
        <button
          type="button"
          onClick={() =>
            void panel.send(action("reality", path + "/reality-check", { version: card.version }))
          }
        >
          现实认知检定
        </button>
        {keeper && (
          <button
            type="button"
            onClick={() =>
              void panel.send(
                action("int", path + "/madness", { version: card.version, checkInt: true }),
              )
            }
          >
            检定 INT
          </button>
        )}
      </div>
      <small>现实认知只投私聊理智骰，由 KP 另行确认损失。</small>
      {!keeper && (
        <form
          onSubmit={(e) =>
            submit(e, panel, (form) => {
              const whisper = form.get("audience") === "whisper";
              void panel.send(
                action("roll", panel.base + (whisper ? `/whispers/${keeperId}` : "") + "/rolls", {
                  characterId: card.characterId,
                  kind: "sanity",
                  bonus: 0,
                  difficulty: "regular",
                  purpose: "面对恐怖",
                  ...(whisper ? {} : channels.speakIn()),
                }),
              );
            })
          }
        >
          <Destination channels={channels} />
          <button>面对恐怖</button>
        </form>
      )}
    </>
  );
}

function Ledger({ scenario, me, channels, cards, changed, dialog }: Props) {
  const keeper = scenario.keeperId === me,
    active = scenario.status === "active";
  const [open, setOpen] = useState(false),
    [id, select] = useState("");
  const panel = useSanity(scenario, keeper, open || !!dialog, changed);
  const { data, result, pending, loadError, busy } = panel;
  const seats = visibleSeats(scenario, me, data?.cards ?? []);
  const current = seats.find((x) => x.card.characterId === (dialog?.id ?? id)) ?? seats[0];
  const channelKey = `${channels.generation}:${channels.target}`;
  const controls = current && { ...current, panel, channels, keeperId: scenario.keeperId };
  const stale =
    active &&
    current &&
    cards.some((c) => c.id === current.card.characterId && c.version > current.card.version);
  const ledger = (
    <section className="abyss-panel abyss-mind" aria-label="理智与疯狂">
      <details open={!!dialog || open} onToggle={(e) => !dialog && setOpen(e.currentTarget.open)}>
        <summary>理智与疯狂</summary>
        <small>{active ? "工具可选，所有建议由 KP 裁定。" : "结团快照 · 只读"}</small>
        <button type="button" disabled={busy} onClick={() => void panel.refresh()}>
          刷新理智记录
        </button>
        <CocError error={loadError} />
        <CocError error={panel.error} />
        {panel.notice && <p role="status">{panel.notice}</p>}
        {pending && (
          <div className="abyss-mind-receipt">
            <p>尚未收到回执，请核对原记录。重试将使用原编号、原受众和原内容。</p>
            <button type="button" disabled={busy} onClick={() => void panel.send(pending)}>
              按原请求重试
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("已核对原记录？清除提醒不会撤销已生效的操作。"))
                  panel.clearPending();
              }}
            >
              已核对，清除待确认项
            </button>
          </div>
        )}
        {!data && !loadError && <p>正在读取理智记录…</p>}
        {data && !current && <p>{active ? "暂无可查看的调查员。" : "本桌未保存理智快照。"}</p>}
        {controls && (
          <>
            {keeper ? (
              <label>
                调查员
                <select
                  aria-label="调查员"
                  disabled={busy || !!pending}
                  value={controls.card.characterId}
                  onChange={(e) => (dialog?.select ?? select)(e.target.value)}
                >
                  {seats.map(({ seat }) => (
                    <option key={seat.characterId} value={seat.characterId}>
                      {seat.characterName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <b>{controls.seat.characterName}</b>
            )}
            <Status card={controls.card} />
            {result && result.receipt.card.characterId === controls.card.characterId && (
              <Feedback result={result} />
            )}
            {stale && <p>角色卡已更新，请刷新理智记录再操作。</p>}
            {active && (
              <fieldset disabled={busy || !!pending || !!loadError || !!stale} key={channelKey}>
                <div key={controls.card.characterId}>
                  <Checks {...controls} keeper={keeper} />
                  {keeper && (
                    <>
                      <Loss {...controls} />
                      <Madness {...controls} />
                    </>
                  )}
                </div>
                {keeper && (
                  <>
                    <Invitations
                      panel={panel}
                      channels={channels}
                      seats={seats.map((s) => s.seat)}
                    />
                    <NewDay panel={panel} seats={seats.map((s) => s.seat)} />
                  </>
                )}
              </fieldset>
            )}
          </>
        )}
      </details>
    </section>
  );
  return dialog ? (
    <CocModal
      title="理智与疯狂"
      close={() => {
        if (!busy) dialog.close();
      }}
    >
      {ledger}
    </CocModal>
  ) : (
    ledger
  );
}
export function SanityPanel(props: Props) {
  const { scenario, me } = props;
  if (
    scenario.status === "recruiting" ||
    !me ||
    (me !== scenario.keeperId && !scenario.participants.some((s) => s.userId === me))
  )
    return null;
  return (
    <Ledger
      key={`${scenario.id}:${scenario.keeperId}:${me}:${sessionGeneration()}:${scenario.status}`}
      {...props}
    />
  );
}
