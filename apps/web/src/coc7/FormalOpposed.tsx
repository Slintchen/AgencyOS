import { useCallback, useEffect, useRef, useState } from "react";
import { Swords } from "lucide-react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import { ChannelNote } from "../platform/scene-chat/ChannelPicker";
import type { Channels } from "../platform/scene-chat/useChannels";
import { CocError, CocModal } from "./shared";
import { useTableRefresh } from "./tableEvents";
import { difficultyLabel, levelLabel, type Card, type Catalog, type Scenario } from "./types";
import { linkOutcomes, type LinkOutcome } from "./opposedLinkRules";
import {
  actorsFor,
  channelKey,
  commandState,
  createFields,
  luckLimit,
  positions,
  requestFor,
  retryOriginal,
  visibleMatches,
  type Actor,
  type Command,
  type Match,
  type OpposedNpc,
  type Position,
  type SideView,
} from "./formalOpposedRules";
import "./formalOpposed.css";

type Props = {
  scenario: Scenario;
  me: string;
  cards: Card[];
  catalog: Catalog | null;
  channels: Channels;
  changed: () => void;
};
type Request = ReturnType<typeof requestFor>;
type Send = (request: Request) => void;
const bonusLabel = (n: number) => (n > 0 ? `奖励 ${n}` : n < 0 ? `惩罚 ${-n}` : "无");

function SelectSide({
  pos,
  actors,
  initial,
  keeper,
}: {
  pos: Position;
  actors: Actor[];
  initial?: Actor;
  keeper: boolean;
}) {
  const [id, select] = useState(initial?.id ?? "");
  const actor = actors.find((a) => a.id === id);
  const name = positions[pos];
  return (
    <section className="abyss-formal-side">
      <label>
        {name}参与者
        <select
          name={pos}
          required
          value={actor?.id ?? ""}
          onChange={(e) => select(e.target.value)}
        >
          <option disabled value="">
            请选择
          </option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {actor?.type === "environment" ? (
        <>
          <label>
            {name}环境名称
            <input name={pos + "Name"} maxLength={80} required />
          </label>
          <label>
            {name}目标值
            <input name={pos + "Target"} type="number" required min={0} max={999} />
          </label>
        </>
      ) : (
        <label>
          {name}检定
          <select name={pos + "Check"} key={id} required>
            {!actor?.checks.length && <option value="">暂无可用检定</option>}
            {actor?.checks.map((c) => (
              <option key={c.kind + c.key} value={`${c.kind}:${c.key}`}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="abyss-formal-modifiers">
        <label>
          {name}难度
          <select name={pos + "Difficulty"}>
            {Object.entries(difficultyLabel).map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          {name}奖惩骰
          <select name={pos + "Bonus"} defaultValue={0}>
            {[-2, -1, 0, 1, 2].map((n) => (
              <option key={n} value={n}>
                {bonusLabel(n)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {keeper && (
        <label>
          <input name={pos + "Hidden"} type="checkbox" />
          {name}暗骰
        </label>
      )}
    </section>
  );
}

function NewMatch({
  scenario,
  me,
  cards,
  catalog,
  channels,
  send,
  base,
}: Props & { send: Send; base: string }) {
  const keeper = scenario.keeperId === me;
  const [npcs, setNpcs] = useState<OpposedNpc[]>([]);
  const [npcError, setNpcError] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!keeper) return;
    let live = true;
    void api<OpposedNpc[]>(`/coc7/scenarios/${scenario.id}/npcs`)
      .then((rows) => {
        if (live) setNpcs(rows);
      })
      .catch(() => {
        if (live) setNpcError("NPC 名单加载失败，请重新打开新建表单重试。");
      });
    return () => {
      live = false;
    };
  }, [keeper, scenario.id]);
  if (!catalog) return <p>暂无检定目录，请刷新房间后重试。</p>;
  const actors = actorsFor(scenario, me, cards, catalog, npcs);
  if (!keeper && actors.length < 2)
    return <p>需要另一名在席调查员。与 NPC 或环境对抗请由 KP 发起。</p>;
  const first = keeper ? actors[0] : actors.find((a) => a.type === "investigator" && a.mine);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const fields = createFields(new FormData(e.currentTarget), actors, keeper);
          const to = channels.speakIn();
          setError("");
          send(requestFor(base, { ...fields, ...to }));
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <ChannelNote channels={channels} />
      <CocError error={npcError} />
      <label>
        对抗标题
        <input name="title" maxLength={120} required placeholder="例如：争夺车钥匙" />
      </label>
      <div className="abyss-formal-pair">
        <SelectSide pos="first" actors={actors} keeper={keeper} initial={first} />
        <SelectSide
          pos="second"
          actors={actors}
          keeper={keeper}
          initial={actors.find((a) => a !== first)}
        />
      </div>
      <p className="abyss-muted">
        {keeper
          ? "暗骰由 KP 掷出。揭示前不公开暗骰细节或原始标题。"
          : "请选择本人和另一名调查员。对方卡值由服务器核定。"}
      </p>
      <CocError error={error} />
      <button className="abyss-primary" disabled={!channels.ready || !channels.target}>
        发起对抗
      </button>
    </form>
  );
}

function SideResult({
  pos,
  side: s,
  active,
  command,
  luck,
  spend,
}: {
  pos: Position;
  side: SideView;
  active: boolean;
  command: (c: Command) => void;
  luck: number;
  spend: (messageId: string, amount: number) => void;
}) {
  const name = positions[pos];
  const max = active ? luckLimit(s, luck) : 0;
  const [amount, setAmount] = useState(1);
  if (s.hidden && !s.name)
    return (
      <section className="abyss-formal-side">
        <b>{name} · 暗骰</b>
        <span>尚未揭示</span>
      </section>
    );
  return (
    <section className="abyss-formal-side">
      <b>
        {name} · {s.name}
        {s.hidden && "（暗骰）"}
      </b>
      <span>
        {s.label ?? "检定"}
        {s.difficulty && ` · ${difficultyLabel[s.difficulty]}`}
        {!!s.bonus && ` · ${bonusLabel(s.bonus)}`}
      </span>
      <div>
        <strong>{s.value ?? "—"}</strong>
        {s.target !== undefined && ` / ${s.target}`}
        {s.level && ` · ${levelLabel[s.level]}`}
        {s.passed === false && " · 未达标"}
      </div>
      {s.tieValue && <span>加赛 D100 · {s.tieValue}</span>}
      {s.luckSpent && <span>已燃运 −{s.luckSpent}</span>}
      {s.confirmed && <small>已确认</small>}
      {active && s.canRoll && (
        <button
          type="button"
          className="abyss-primary"
          onClick={() => command({ action: "roll", side: pos })}
        >
          {name}掷骰
        </button>
      )}
      {max > 0 && (
        <details>
          <summary>燃烧幸运 · 可用 {luck}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (s.messageId && Number.isInteger(amount) && amount >= 1 && amount <= max)
                spend(s.messageId, amount);
            }}
          >
            <label>
              {name}消耗幸运
              <input
                type="number"
                min={1}
                max={max}
                required
                value={amount || ""}
                onChange={(e) => setAmount(Number(e.target.value))}
              />
            </label>
            <p>
              调整后 {(s.value ?? 0) - amount}，剩余幸运 {luck - amount}。燃运后不获成长标记。
            </p>
            <button disabled={amount < 1 || amount > max}>确认燃运</button>
          </form>
        </details>
      )}
      {active && s.canConfirm && (
        <button type="button" onClick={() => command({ action: "confirm", side: pos })}>
          {name}确认
        </button>
      )}
    </section>
  );
}

function KeeperActions({ match, command }: { match: Match; command: (c: Command) => void }) {
  const { canBreakTie, canReveal, canRule, canCancel } = commandState(match, true);
  const [outcome, choose] = useState<LinkOutcome | "">("");
  return (
    <>
      <div className="abyss-actions">
        {canBreakTie && (
          <button type="button" onClick={() => command({ action: "tie_break" })}>
            双方加赛 D100
          </button>
        )}
        {canReveal && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm("向原频道受众揭示双方身份、检定、结果和标题？揭示后无法收回。"))
                command({ action: "reveal" });
            }}
          >
            揭示暗骰
          </button>
        )}
        {canCancel && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm("取消这场对抗？已掷的骰和已消耗的幸运不会回滚。"))
                command({ action: "cancel" });
            }}
          >
            取消对抗
          </button>
        )}
      </div>
      {canRule && (
        <details>
          <summary>手动裁定</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const note = String(new FormData(e.currentTarget).get("note") ?? "").trim();
              if (outcome) command({ action: "rule", outcome, ...(note && { note }) });
            }}
          >
            <label>
              裁定结果
              <select
                required
                value={outcome}
                onChange={(e) => choose(e.target.value as LinkOutcome)}
              >
                <option value="" disabled>
                  请选择
                </option>
                {Object.entries(linkOutcomes).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            <label>
              公开说明
              <textarea rows={2} name="note" maxLength={500} placeholder="请勿写入暗骰信息" />
            </label>
            <p className="abyss-muted">
              {match.first.hidden && match.second.hidden
                ? "双方均为暗骰，裁定仅 KP 可见。"
                : "裁定将直接结算并公开结论和说明，不揭示暗骰。"}
            </p>
            <button className="abyss-primary" disabled={!outcome}>
              发布裁定
            </button>
          </form>
        </details>
      )}
    </>
  );
}

function MatchCard({
  match: m,
  keeper,
  channels,
  luck,
  send,
  base,
}: {
  match: Match;
  keeper: boolean;
  channels: Channels;
  luck: number;
  send: Send;
  base: string;
}) {
  const state = commandState(m, keeper);
  const channel = channels.tabs.find((t) => t.key === channelKey(m));
  const command = (c: Command) =>
    send(requestFor(`${base}/opposed/${m.id}/commands`, { ...c, version: m.version }));
  const spend = (id: string, amount: number) =>
    send(requestFor(`${base}/rolls/${id}/luck`, { amount }));
  return (
    <article className="abyss-formal-match">
      <header>
        <h3>{m.title}</h3>
        <span>{state.status}</span>
      </header>
      <small>
        {m.scene
          ? `场景 · ${channel?.name ?? "原场景"}`
          : m.faction
            ? `阵营 · ${m.faction}`
            : "全桌"}
        {m.revealed && " · 已揭示"}
        {m.round > 1 && ` · 第 ${m.round} 轮`}
      </small>
      <div className="abyss-formal-pair">
        {(["first", "second"] as const).map((pos) => (
          <SideResult
            key={pos}
            pos={pos}
            side={m[pos]}
            active={state.active}
            command={command}
            spend={spend}
            luck={luck}
          />
        ))}
      </div>
      {m.outcome && (
        <p className="abyss-formal-outcome">
          {linkOutcomes[m.outcome]}
          {m.note && ` · ${m.note}`}
        </p>
      )}
      {state.canBreakTie && <p>暂未分胜负。可手裁或加赛，建议 D100 较低者胜。</p>}
      {keeper && <KeeperActions key={m.version} match={m} command={command} />}
    </article>
  );
}

/** Room keys this component by table, session, role and channel generation. Keep retries here,
 * outside the modal: dismissing a tool must not lose an uncertain roll or block other tools. */
export function FormalOpposed(props: Props) {
  const { scenario, me, cards, channels, changed } = props;
  const keeper = scenario.keeperId === me;
  const base = `/coc7/scenarios/${scenario.id}`;
  const path = base + "/opposed";
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [rows, setRows] = useState<Match[]>();
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Request>();
  const mounted = useRef(false),
    serial = useRef(0),
    sending = useRef(false);
  const refresh = useCallback(async () => {
    const seq = ++serial.current,
      gen = sessionGeneration();
    try {
      const result = await api<{ items: Match[] }>(path);
      if (!mounted.current || seq !== serial.current || !isCurrentSession(gen)) return;
      setRows(result.items);
      setLoadError("");
    } catch (err) {
      if (!mounted.current || seq !== serial.current || !isCurrentSession(gen)) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) setRows([]);
      setLoadError((err as Error).message);
    }
  }, [path]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);
  useTableRefresh(
    scenario.id,
    ["chat"],
    () => void refresh(),
    open ? 4000 : 15000,
    open ? 15000 : 60000,
  );

  async function send(request: Request) {
    if (sending.current || (pending && pending !== request)) return;
    sending.current = true;
    setBusy(true);
    setError("");
    const gen = sessionGeneration();
    try {
      await api(request.path, { method: "POST", body: request.body });
      if (!mounted.current || !isCurrentSession(gen)) return;
      setPending(undefined);
      if (request.path === path) setCreating(false);
      changed();
    } catch (err) {
      if (!mounted.current || !isCurrentSession(gen)) return;
      const retry = !(err instanceof ApiError) || retryOriginal(err.status, err.code);
      setPending(retry ? request : undefined);
      setError((err as Error).message);
      if (err instanceof ApiError && [401, 403].includes(err.status)) setRows([]);
    } finally {
      if (mounted.current && isCurrentSession(gen)) {
        await refresh();
        sending.current = false;
        setBusy(false);
      }
    }
  }

  const matches = visibleMatches(rows ?? [], scenario.id, keeper, channels.channels);
  const luck = cards.find((c) => c.ownerId === me)?.resources.luck ?? 0;
  const waiting = matches.filter(
    (m) =>
      m.first.canRoll ||
      m.first.canConfirm ||
      m.second.canRoll ||
      m.second.canConfirm ||
      commandState(m, keeper).canBreakTie,
  ).length;
  return (
    <>
      <button
        type="button"
        className="abyss-rules-button"
        onClick={() => {
          setOpen(true);
          void refresh();
        }}
      >
        <Swords size={16} />
        标准对抗{pending ? " · 待核对" : waiting > 0 && ` · ${waiting} 待响应`}
      </button>
      {open && (
        <CocModal wide title="标准对抗" close={() => setOpen(false)}>
          <div className="abyss-formal">
            <p>
              先比成功等级，同级再比目标值。双方失败不判胜负。也可以直接自由掷骰或由 KP 口头裁定。
            </p>
            <div className="abyss-actions">
              <button
                type="button"
                disabled={busy || !!pending}
                onClick={() => {
                  setCreating(!creating);
                  setError("");
                }}
              >
                {creating ? "返回对抗列表" : "新建对抗"}
              </button>
              <button type="button" disabled={busy} onClick={() => void refresh()}>
                刷新对抗
              </button>
            </div>
            <CocError error={loadError} />
            <CocError error={error} />
            {pending && (
              <div className="abyss-operation-pending">
                <p>操作结果未确认，请核对记录。重试将使用原编号和原内容。</p>
                <button type="button" disabled={busy} onClick={() => void send(pending)}>
                  按原请求重试
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("已核对记录？清除本机待确认项不会撤销服务器上的操作。")) {
                      setPending(undefined);
                      setError("");
                    }
                  }}
                >
                  已核对，清除待确认项
                </button>
              </div>
            )}
            <fieldset disabled={busy || !!pending}>
              {creating && <NewMatch {...props} send={send} base={path} />}
              {!creating && !rows && !loadError && <p>正在读取对抗记录…</p>}
              {!creating && rows && !matches.length && !loadError && <p>暂无可见的对抗记录。</p>}
              {(!creating || pending) &&
                matches.map((m) => (
                  <MatchCard
                    key={m.id}
                    match={m}
                    keeper={keeper}
                    channels={channels}
                    luck={luck}
                    base={base}
                    send={send}
                  />
                ))}
            </fieldset>
          </div>
        </CocModal>
      )}
    </>
  );
}
